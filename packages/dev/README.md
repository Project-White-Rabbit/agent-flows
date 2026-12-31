# @agent-flows/dev

Dev workflow commands for any repository, written as [agent-flows](../core) flows and shipped as plugins: `dev-flows-base` (this package: every flow, as plain files for each host, and the commands they run) and `dev-flows`, the commands people type, for Claude Code ([`plugins/dev-flows`](../../plugins/dev-flows): `/dev-flows:…`), Cursor ([`plugins/dev-flows-cursor`](../../plugins/dev-flows-cursor): `/dev-flows-…`), Codex ([`plugins/dev-flows-codex`](../../plugins/dev-flows-codex): `$dev-flows:…`), and Amp ([`plugins/dev-flows-amp`](../../plugins/dev-flows-amp): `dev-flows:…`). On Claude Code, installing `dev-flows` installs `dev-flows-base` with it; elsewhere, install both. The commands below are written in Claude Code's form. See [How it's built](#how-its-built).

## Install

```
/plugin install dev-flows --marketplace Project-White-Rabbit/agent-flows
```

On Claude Code before 2.1.275, add the marketplace first: `/plugin marketplace add Project-White-Rabbit/agent-flows`, then `/plugin install dev-flows@agent-flows`.

Before 0.10.0 the plugin was named `agent-flows`, so its commands were `/agent-flows:…`. To move over, run `/plugin uninstall agent-flows@agent-flows`, then install `dev-flows` as above. The repo's `.agent-flows/config.json` carries over unchanged.

### Cursor, Codex, and Amp

The same flows ship for Cursor, Codex, and Amp: the base renders every flow once per host (`flows/<host>/`), in that host's conventions (Cursor's `/dev-flows-sync`, Codex's `$dev-flows:sync`, Amp's `dev-flows:sync`, and each host's way of asking a question). These hosts have no plugin dependencies, so install the base beside the front end:

- **Cursor:** install `dev-flows` and `dev-flows-base` from this repository's marketplace (`.cursor-plugin/marketplace.json`). `dev-flows` is [`plugins/dev-flows-cursor`](../../plugins/dev-flows-cursor).
- **Codex:** `codex plugin marketplace add Project-White-Rabbit/agent-flows`, then install `dev-flows` and `dev-flows-base` from it (`.agents/plugins/marketplace.json`). `dev-flows` is [`plugins/dev-flows-codex`](../../plugins/dev-flows-codex).
- **Amp:** one clone holds both the base and `dev-flows` ([`plugins/dev-flows-amp`](../../plugins/dev-flows-amp)); link the front end into Amp's plugins, then run `plugins: reload` from Amp's command palette (or start a new session). `git pull` in the clone updates both.

  ```
  git clone https://github.com/Project-White-Rabbit/agent-flows ~/.config/agent-flows/dev-flows-base
  mkdir -p ~/.config/amp/plugins
  ln -s ~/.config/agent-flows/dev-flows-base/plugins/dev-flows-amp ~/.config/amp/plugins/dev-flows
  ```

Each command finds the base itself (no startup hook tells these hosts where it is): the newest `dev-flows-base` where that host, or any other, installs plugins, else the clone at `~/.config/agent-flows/dev-flows-base`.

Commands run with the `node` already on the machine (22.18+, which runs TypeScript directly). The plugins have no npm dependencies and no build step.

### Updates

Claude Code doesn't auto-update plugins from this marketplace unless you turn it on: `/plugin` → **Marketplaces** → `agent-flows` → **Enable auto-update** (or, for everyone in a repo, `"autoUpdate": true` on the marketplace's `extraKnownMarketplaces` entry in its `.claude/settings.json`). Auto-update updates `dev-flows-base` too, even when `dev-flows` itself didn't change. Otherwise update by hand: `claude plugin marketplace update agent-flows`, then `claude plugin update dev-flows-base@agent-flows` (updating `dev-flows` doesn't update the base). Either way, a new version takes effect in the next session or after `/reload-plugins`.

## Commands

| Command | What it does |
|---|---|
| `/dev-flows:configure [auto \| manual] [local \| replace] [section \| capability ...]` | Detects the base branch and the integrations the repo uses (GitHub, GitLab, Graphite, Claude Code's GitHub Action, Linear, Jira, Vercel, Railway, Neon, Sentry, PostHog, Slack, Lore, Figma, Superset, Orca, Conductor, git worktrees), fills in their ids from MCP servers, CLIs, or you, writes `.agent-flows/config.json` after you confirm, and prints the resulting config. `auto` settles everything with one clear answer and asks only about what's ambiguous; `manual` goes through every section one at a time, skipped ones included; with neither, it asks which. Name sections or capabilities (`/dev-flows:configure linear vercel`, `/dev-flows:configure issueTracker`) to walk just those. Idempotent: re-running keeps existing values, remembers declined integrations, and changes nothing when nothing new turns up. `local` writes to this machine's [override](#local-override) instead, for a repo whose config isn't yours to change, layered over the committed config; `replace` makes the override the whole config. |
| `/dev-flows:audit [loop] [PR number or URL \| files, or what to audit in words]` | Checks whether work is correct and fixes what's wrong. With no scope it audits everything on the branch (commits ahead of its base or stack parent, uncommitted changes, and untracked files); a PR only when its branch is the one checked out here, since its fixes would otherwise land on the wrong branch (it stops, and names the worktree that has it); words are resolved to files. A fresh subagent looks for real bugs, by the repo's rubric (`evaluate.instructions`) when there is one, and the session confirms each finding against the code, makes the smallest fix it's sure of, adds a test where the package has them, and runs the repo's checks (`ready.checks` and `ready.tests`, else the touched packages' scripts). A finding that needs your call (a product decision, a public contract, a migration [the repo's policy](#database-migrations) leaves to you, a dependency version) is set aside and asked about at the end. One pass by default; `loop` audits the updated code again until [a pass finds nothing to fix or it stops for another reason](#when-audit-loop-stops). It never commits or pushes: fixes stay uncommitted on top of your own edits, which it never reverts, reformats, or stages, and it keeps a patch of only what changed since it started (`audit.ts`). Use evaluate to only read and get a verdict, and ready to get the branch to a green PR. |
| `/dev-flows:cancel [force]` | Abandons the current branch's work, the destructive sibling of sync: closes its pull request (`prClose`), deletes the remote branch, and cancels its issue, stops the dev server `/dev-flows:server` started in the worktree, then runs the repo's own teardown as [hooks](#hooks) (`cancel.after`: a database branch, dev servers, a marker a worktree setup script reads). Invoking it is the confirmation. Each step with nothing to act on (no pull request, no remote branch, no issue) is skipped and said so, and the dev server stop and teardown still run. It never moves an issue already done or canceled. It finds the issue the branch names (the issue sync recorded for it, a ref in the branch name, the PR body); when there's none, it looks for one, issues whose `> Branch:` line names the branch (`findIssue`) first, then a search (`searchIssues`) beside create-tickets' ranking of every recent issue (`tickets.ts match` over `recentIssues`, on the PR title and commit subjects), and asks which one, if any, to cancel or mark done. An issue other pull requests are attached to, merged ones included, stays open. Refuses on the base branch and the [protected branches](#protected-branches), on a branch others are stacked on (the stacking integration's `downstack`, and any open pull request based on it, from the source-control `childPrs`, so [GitHub stacks](#stacking-on-github) and ones made by hand count; a list it can't read refuses too), and on a merged pull request (finish cleans up after a merge, and is the one to run for finished work with nothing to merge, whose issue it moves to done), and stops on a failed lookup rather than reading it as absence. Never deletes the local branch or touches the working tree. `force` runs unattended (a workspace teardown script): it asks nothing, and an issue it only looked up is left open. Emulates bitfab-dev's `close`, with its Neon, dev-server, and closed-marker steps as the repo's hooks. |
| `/dev-flows:create-tickets [notes URL \| pasted notes \| sentence] [--yes] [--tracker <entry>] [--tracker-project <name>]` | Turns planning notes into issues in the configured issue tracker: each planned item becomes one issue with its action items as a checklist, and issues that already describe the same work are updated instead of filed twice. `tickets.ts match` scores every open issue and every one closed in the last 90 days (`recentIssues`) by the words it shares with each item, alongside the tracker's own search (`searchIssues`), and matches without asking on the same title or an issue already filed from the same notes. Priority, labels, estimate, cycle, project, assignee, due date, and blocked-by links come from the notes, then the repo's agent instructions, then the tracker's config. A new issue the notes don't rank follows the team's own rules when the config has them ([`tickets.priorityGuidance`](#ticket-rules)); where they say nothing, it is `low` when it's clearly minor, else takes the priority of the issue it comes out of, the current branch's or one the notes name, whether that issue is open, done, or canceled (a follow-up, a split-off piece, a blocker, a bug found on the way), else the default, and the agent picks another when the work itself plainly calls for it (a data-loss bug found during a low task); the table says which (`high (from ENG-12)`, `none (guidance)`, `low (minor)`, `urgent (judged)`), and an issue that already exists keeps its priority. It shows one table (drawn by `tickets.ts check`) and files on one confirmation; `--yes` skips it when nothing needs an answer. The plan lives in the worktree's git dir and records each filed issue, so a re-run only updates. `match [--branch <branch>] <text>` only looks and writes nothing: sync uses it to find a branch's issue. Matching also weighs the open issues in each item's project (`projectIssues`) and each candidate's parent and open sub-issues; a matched issue can be moved under another parent. Before filing, `check` reports names the tracker doesn't have (people, projects, labels, and cycles from `fieldOptions`, and blocked-by issues), applies the config's [ticket rules](#ticket-rules), accepts a project or label named by a unique part of its name, gives a new sub-issue its parent's project, and asks about overdue sub-issues, sub-issues that force a parent's priority up, and matches with no project. New issues are filed in the todo state; `none` is a priority, for a team's lowest rank. Emulates bitfab-dev's `notes-to-tickets`. |
| `/dev-flows:evaluate [full] [record] [PR number or URL]` | Read-only shippability review of the current branch (committed, uncommitted, and untracked work) or a PR: what it does in plain English, prioritized risks, and a verdict. Diffs against `repo.baseBranch`, or a stacked branch's parent (through the stacking integration) so the review covers only its own work, and reads PRs through whichever source-control integrations are configured. With an issue tracker, the branch's issue (found the way cancel finds it, reading only) is what the judge reads the diff against, a gap being an observation, never the verdict. [Its record](#evaluates-record) is settings: keep the verdict on the pushed head for finish to gate on, review only the files that moved since (`evaluate.scope: delta`; `full` reviews everything), have a fresh subagent judge, record a confirmed HIGH risk as `stop` (`evaluate.stopOn: high`), give the judge the repo's own rubric (`evaluate.instructions`), run the tests the change touches (`evaluate.tests`) and the repo's own scan of the diff (`evaluate.scan`) first, both as findings the review verifies, and fetch the base first (`evaluate.fetch`). `record` records one run's verdict without the setting. |
| `/dev-flows:finish [stack \| branch] [squash \| merge \| rebase] [no-ready] [cleanup]` | Lands the current branch's pull request, or, when there's [nothing to land](#when-theres-nothing-to-land), moves its issue to done and cleans up. Pre-flight refuses on the base branch or a [protected one](#protected-branches), uncommitted changes, a merged or closed PR, or a PR that targets neither `repo.baseBranch` nor its stack parent (one opened by hand often targets the host's default branch), and runs `/dev-flows:sync` first when there's no PR yet (which commits what's uncommitted, unless `finish.requireClean` refuses first). With a stacking integration it reads the branch's chain (`downstack`) and, when branches sit below it, asks whether to land the whole chain or just this branch (`stack` and `branch` skip the question); a chain must have an open PR on every branch and no failing checks before anything merges. When `/dev-flows:ready` has never run on the branch (it records each run with `ready.ts mark`, which `ready.ts last` reads), finish runs `/dev-flows:ready loop` in place of its own sync, so the cleanup, checks, and CI fixes happen before anything lands, and stops unless ready ends green; `no-ready` skips it for one run, `finish.runReady: false` every time, and `finish.sync: remote` never runs it, since ready pushes. Otherwise sync (only the pull request and issue with `finish.sync: remote`, so nothing is pushed), mark ready (`prReady`, every draft in the chain), wait up to 30 minutes (or `finish.ciTimeout`) for CI on the pushed head (`ready.ts ci`), and ask the host whether it would merge (`prMergeState`): failed checks the base doesn't require don't block, required checks, reviews, and conflicts do. A base that moved while CI ran doesn't stop it: finish catches the branch up (sync, or ready loop), pushes, and waits for CI on the new head again, up to `finish.catchUps` times (3 by default; never with `finish.sync: remote` or for a stack). One branch merges through the source-control host's `prMerge`, pinned to the commit CI passed on (squash by default, a merge commit for a branch in a stack of more than one); a chain merges through the stacking integration's `mergeStack` (Graphite's `gt merge`, or, with [GitHub stacking](#stacking-on-github), each pull request retargeted to the base and merged with a merge commit pinned to its head, bottom first). Only once the host says merged: `/dev-flows:sync remote` (the issue moves to done, linked errors resolve at `resolve` level) and the remote branch is deleted, unless branches stacked above still target it. The dev server `/dev-flows:server` started in the worktree is stopped. Never bypasses the host (no admin or auto-merge) and never deletes the local branch or worktree. [Its own gates and the deploy watch](#finishs-gates-and-deploy-watch) are settings: every check passing, [a recorded evaluation](#evaluates-record) of the commit that lands (`finish.requireEvaluation`), unresolved review threads, how it syncs, and watching what the merge deployed (how long, and the failed steps' log tails). It waits only on the checks the base requires (the `checks` op, given the base, says which; all of them when it can't) and leaves out `ready.ignoreChecks`. `finish.issueOnMerge` says what happens to the issue: `close` (the default) moves it to done, `tracker` leaves that to the tracker's own integration with the host, and `leave` keeps its state as it is; with nothing to land there's no merge for the tracker to act on, so `tracker` has finish move it too. The repo's own checks and teardown run as [hooks](#hooks) (`finish.before`, `finish.beforeCi`, `finish.after`), with the pull request numbers as `{pr}` and `{prs}`: a `finish.beforeCi` hook can commit a changelog entry the CI wait then covers. Emulates bitfab-dev's `merge`, without its changelog, release, and per-worktree server and database cleanup (hooks can do the repo's part). |
| `/dev-flows:preview [page] [what to try]` | Shows the branch's work running, and the skill an agent should reach for when you want to watch the work in a browser (to see, try, check, or test it there); not for running the test suite or the repo's e2e tests. It gets this checkout's dev server from `/dev-flows:server` (which starts it when it isn't running), then picks the page: the one given (a path, a URL, or words), else the one this session has been working on, else the page the branch's changes are most about, mapped through the framework's routes (a changed component counts through the pages that use it), checks it answers, and opens it in the browser of the workspace app this session runs in (the `browser` capability's `openUrl`, in Superset's or Orca's browser beside the agent: a tab of its own by default, or a split on one side of the agent's pane, or Superset's right sidebar, as the integration's `browser` field says; Superset's is shown with `superset panes open browser`, or a browser pane already in the layout the person sees, never an agent's own automation pane), else, when the repo hasn't configured one, in the browser of the workspace app the session plainly runs in through that app's CLI or skill, else with the session's own browser tools, else in the system's default browser. When the session can see that browser (its own browser tools, or tools for the workspace app's pane), it looks at the page and makes sure it loaded: a connection error, blank page, or "compiling" screen from a server still starting gets a reload every few seconds for up to a minute, and an error the page itself throws (a build error, an exception) is left showing, with its message and the server's log lines in the report. Then it runs the repo's `preview.afterOpen` [hooks](#hooks) on that page, such as a prompt to sign in as a test user, done in that browser when the session can drive it and otherwise passed on to you. When you asked to try, check, or test something (in the argument, or in what you said before it ran), it then does that in the same browser, clicking through as you would and looking at the page after each step, so you watch it beside the session, and reports each step and what the page showed; never in a headless browser, a Playwright script, or another browser, and when the session can't drive that browser it lists the steps for you instead. Never starts, stops, or restarts a server itself, and never edits, commits, or pushes. |
| `/dev-flows:prototype [description \| design [design link] \| stop]` | Mocks up a UI from a description, so a direction can be judged before anyone writes production code: a clickable page with realistic data, every control working (tabs, modals, filters), and the states that matter (empty, error). A change to a screen the app already has is mocked up in place, with that screen's real layout and labels around it. Its look comes from `prototype.style` (the files with the product's design tokens, or words), else the team's design system through the `design` integrations (their `styleGuide` op: Figma's variables, text styles, and components), else the repo's own Tailwind theme and stylesheet, else a neutral one. It's shown in the first place the session can, in the order `prototype.show` lists them (`page`, `design`, `browser` by default; one left out is never used, and the ones after the place that works are its backups): a page the host publishes for the person (an artifact or canvas tool), else the team's design tool (a `design` integration at `write`, through its `showMockup` op), else a browser (the workspace app's beside the agent, the session's own, or the system's), served from a scratch folder in the worktree's git dir by `prototype.ts serve`, uncached so a reload shows the latest edit. When the session can see it, it looks at the mockup there (in the workspace app's browser pane through that app's CLI when it opened there, before the session's own browser tools, which can be the person's main Chrome), fixes what's broken, and clicks through its states. Feedback afterwards changes it in place, or makes a variant for a new direction. `design` (or asking for it, or a design link) puts the current mockup in every `design` integration at `write` (or the one named), replacing what it put there earlier in the session; a `design` integration at `read` only lends its look. `stop` stops a browser mockup's server. Never writes in the working tree, commits, or pushes, unless `prototype.dir` (off by default) names a folder in the repo the team keeps its mockups in: then each mockup is also saved there as `<name>.html`, updated with every change and left uncommitted. `prototype.index` (off by default) names a Markdown file in the repo that records each mockup, so the team keeps where its mockups live even without keeping the pages: an entry per mockup with what it shows and its lasting links (the hosted page, such as a Claude artifact; the design tool's link; the page kept in `prototype.dir`), its branch and date, updated in place by `prototype.ts record` with every change and left uncommitted. Text outside the entries is left alone, and a localhost link is never recorded. Emulates bitfab-dev's `prototype`, without its `prototypes/` folder of committed HTML files, and with its Figma export as the `design` capability. |
| `/dev-flows:ready [loop \| draft \| help] [--review \| --no-review] [--skip <steps>] [--ignore-check <pattern>]` | Takes finished branch work to a ready, green PR. Local cleanup first, scoped to what the branch touches (`ready.ts plan`: the merge base, against `origin/<base>`, which a failed fetch of `repo.baseBranch` stops on rather than read stale, or for a stacked parent whichever of origin's and the local branch is closer; changed files, the package each belongs to with its check scripts, and the agent instructions above them, with the path-scoped rule files in `.claude/rules/` and `.cursor/rules/` whose globs match): what must change with the branch (docs, mirrored files, generated output, a version bump, a schema change's migration when [the repo's policy](#database-migrations) is to create it), tests for new behavior, then the config's `ready` commands or each touched package's fix and check scripts, with only the relevant tests and output kept out of context. Then `/dev-flows:sync local`, the push (opening the PR when there's none), marking the PR ready (`prReady`), and `/dev-flows:sync remote`, so the issue moves to in review. Last, a CI pass on the pushed commit: it waits for the `checks` op, given the pull request's base so a required check that hasn't reported yet counts as pending, to settle (`ready.ts ci wait`, up to 15 minutes, or `ready.ciTimeout`; a check in `ready.requiredChecks` is held out for the same way), reads failed logs (`checkLog`; a failed code-scanning check like CodeQL, which has no log, through its open alerts, `codeScanningAlerts`) and automated reviewers' threads (`reviewThreads`), fixes only what's high-confidence, reruns the local fix and check commands on the batch, pushes it once, and resolves the threads it fixed (`resolveThread`); anything needing judgment (source logic, a migration the policy leaves to you, dependency versions, cancellations, flaky or unrelated failures) is handed back. With a [code reviewer](#code-review-on-request) configured, `--review` (or every run, at `every`) asks it to review the published commit and treats its findings like an automated reviewer's threads. `loop` repeats until a pushed commit goes green, stopping when a fix doesn't work (the stall guard: a check a push meant to fix fails again, or a pass fails every check the one before it did) or, with `ready.maxPasses`, after that many passes; `draft` leaves the PR a draft. The report says whether sync created or updated the issue, and gives open and resolved counts per automated reviewer. When the stacking integration's `submit` fails, ready (and sync) push with `--force-with-lease` and say so. `--skip` turns off steps for one run (`cleanup`, `tests`, `fix`, `checks`, `local` for those four, `ci`, `reviews`, `all`), and `--ignore-check` leaves CI checks matching a pattern out of the wait and the fixes; the config's `ready.skip` and `ready.ignoreChecks` do the same for every run. The repo's own checks and steps run as [hooks](#hooks) at `ready.before`, `ready.beforePublish`, `ready.beforePush` (after the commit, before the push), and `ready.after`, whatever is skipped. Python repos' checks take the changed files and the tests ready picks (`{files:*.py}`, `ready.tests` with `{tests}`), and configure proposes them from Ruff, Black, Flake8, and pytest. Refuses on a [protected branch](#protected-branches). Needs a source-control integration at `write`. Emulates bitfab-dev's `ready`, and works on branches bitfab-dev's sync started. |
| `/dev-flows:server [up \| restart \| adopt \| stop [all] \| down \| list \| status] [<branch>]` | Owns a worktree's dev server, so preview, finish, and cancel don't each have to. Finds the one this checkout already runs (a process listening from inside the checkout, or the one it started earlier), or starts `server.command` in the background, its output in a log in the repo's git dir, and waits until it answers (`server.timeout`, 120 seconds by default). With no `server.command`, it finds the repo's own (a `dev` script, the README) and says `/dev-flows:configure server` saves it. When `server.url` is set and another checkout's server holds it, it says whose rather than use that checkout's. Each server it starts runs under a watchdog that stops it once its worktree is deleted, or once nothing has been connected to it (no page open on it) for `server.idleTimeout` minutes (240 by default; 0 for never). It records the servers it starts for the whole repo (in its common git dir), and every run stops any left by a deleted worktree. When the server it finds isn't watched (started by hand, or by an older dev-flows), it asks whether to restart it under the watchdog (`adopt` does without asking), stopping only the server's own process tree, never the shell it runs in. `stop` stops the one it started in this worktree, never one started by hand; `stop all` every one it started in the repo's worktrees; `list` lists them. `/dev-flows:finish` (once merged) and `/dev-flows:cancel` stop this worktree's. With `server.ports` (`3001-3099`), each worktree's server gets a port of its own, as `$PORT` and `{port}` in `server.command`. Every start and stop of a server it started, whoever does it (the watchdog's idle stops included), runs the repo's `server.started` and `server.stopped` [hooks](#hooks) with the server's `{url}`, for a local file that holds its address. `restart` stops this worktree's server and starts it again; `up`, `down`, and `status` are other names for the default, `stop`, and `list`. A branch after any mode (`up feature/x`, as bitfab-dev's server took) works on that branch's server: the one of the worktree that has it checked out (`server.ts --branch`), or, with `server.up` and no worktree holding it, the manager's, given the branch as `{branch}` and an empty `{worktree}`. A repo whose servers [a manager of its own](#hooks) runs (a daemon that starts them in the background, such as Bitfab's `dsm`) sets `server.up`, `server.down`, `server.restart`, `server.status`, and `server.list` instead of `server.command`: each mode then runs the manager's command, with no watchdog, and finish and cancel stop the server through `server.down`. |
| `/dev-flows:start-work [issue ids \| notes] [--start-only] [--reuse] [--no-ticket] [--confirm] [--section <name> \| --section-by-rank \| --no-section] [--workspaces <entry>] [--workspaces-repository <name>] [--pr <n> [--pr-branch <stack \| push>]]` | Opens one workspace per issue, each on its own branch with a coding agent already working from the issue. Given notes, it files them first with `/dev-flows:create-tickets` (so work the notes don't rank follows `tickets.priorityGuidance`, and otherwise work that comes out of an issue, open or closed, takes its priority) and starts every issue that run filed or updated; given issue ids, it starts those. `--start-only` files nothing (it starts the open issues the notes already match, or the last create-tickets run's). Skips closed issues and issues that already have a workspace or git worktree on their branch, adds a `> Branch:` line so sync finds each issue, and moves issues not started yet to in progress. `--reuse` takes one issue in the current workspace instead, renaming its branch (unless pushed; through the stacking integration's `rename` when there is one, so its record follows) and the workspace after the issue (the `renameWorkspace` op); `--no-ticket` files no issue and touches no tracker: it opens a workspace on the work, named after a short title, with the agent working from the notes (with `--reuse`, it renames the current workspace instead). It is what start-work does when the repo has no issue tracker configured, so it works without one; issue ids and `--start-only` still need one. Workspaces open through the `workspaces` capability: Superset or Orca (local workspaces, agent started for you), Conductor (cloud workspaces; its CLI can't open local ones), or plain git worktrees (you get the command that starts the agent). With more than one set up, new workspaces open in the app this session runs in: the one whose variable is set in this terminal, else the one that says this checkout is one of its worktrees (never judged by folder, since each app lets you put worktrees anywhere). `--workspaces <entry>` picks another. `--workspaces-repository <name>` opens the workspaces in another project of the workspaces integration (another repository it manages), for work tracked here that lands there, in that repository's sidebar section for each issue's priority, and the way that repository's own config says (see [Work opened in another repository](#work-opened-in-another-repository)). `--pr <n>` works on one issue off a teammate's pull request (see [Work off a teammate's pull request](#work-off-a-teammates-pull-request)); an issue started without it whose pull requests are all a teammate's is asked about first (with `--yes`, it starts fresh and the report names `--pr`). The `work.ts` command decides what starts, on which branch, and in which sidebar section: the one named after the issue's priority (or the repo's own name for it in `tickets.ranks`), unless `--section <name>` or `--no-section` says otherwise. An issue with no priority goes in none, unless `tickets.ranks` names that rank or `--section-by-rank` is given (it goes in `No priority`). Work with no issue goes in the current workspace's section, and `--reuse` leaves the workspace in the section it's in unless a section flag moves it. A section already in use for the same priority is used [however it's written](#how-sections-are-matched). |
| `/dev-flows:sync [local \| remote \| workspace-names \| workspace-sections] [issue id] [--tracker <entry>] [--tracker-project <name>] [--no-catch-up]` | Keeps the branch, its draft PR, and its issue in step with the work. `local` commits and catches up to `repo.baseBranch` (restacking through the stacking integration when there is one, else `git merge`; a stacked branch whose parent already merged is moved onto that parent's base with the stacking integration's `reparent`, keeping only its own commits; with [GitHub stacking](#stacking-on-github), a stacked branch catches up by merging its parent and its PR opens against the parent); `remote` refreshes the PR body and the issue (state follows the PR, but a done or canceled issue stays closed unless you say to reopen it) and resolves linked errors once the PR merges (every ref on the PR body's error lines too, `> Errors:` or one named for the tracker, such as bitfab-dev's `> Sentry: Fixes WEB-4P`, read by `sync.ts survey --pr-body`, so a ref only the PR holds still resolves); the default does both and pushes. Before filing an issue it searches open and recently closed ones for the same work (through `/dev-flows:create-tickets match`), reusing a match or filing a sub-issue; it sets priority (once, then leaves it to people, asking for a due date when [`tickets.dueDateRequired`](#ticket-rules) covers it), labels, estimate (on `tickets.estimateScale`, when set), cycle, and project from the tracker's config and the repo's agent instructions. A re-run with nothing changed stops at a no-op gate (still saying when the base moved and the PR no longer merges cleanly), using per-branch state kept in the repo's git common dir, so it follows a branch from worktree to worktree. Needs a source-control integration outside `local` mode; stacking, issue tracking, error tracking, and session sharing (a `> Lore:` link to the session in the PR and issue) are used when configured. Takes over branches bitfab-dev's sync synced: it reads its issue and error refs from `.bitfab-dev/state.json`, finds issues by its bare `> Branch:` line, and replaces its PR body sections instead of adding a second Summary and Test plan. It keeps writing such a branch in bitfab-dev's format, and with the config's `sync` section set to that format, the two can take turns on any PR. A retitled issue keeps the blocker mark at its start; the report gives the stacking tool's URL for the PR (its `prUrl` op, when `submit` printed none); `--leave-issue` (finish passes it unless `finish.issueOnMerge` is `close`) links the issue without changing it. The PR links its issue with the tracker's closing form (`Fixes <ID>`) for an entry at `track` and the linking-only form (`Part of <ID>`) at `link`; with `finish.issueOnMerge: leave` it writes the linking-only form at `track` too, so the tracker's own integration doesn't move the issue to done on merge, while sync keeps filing and updating the issue itself. A team moving from another sync tool takes its branches over with `sync.adoptState` and `sync.adoptHeader`, and [the `sync` section's other fields](#syncs-format) set the PR body's link line, footer, an issue line when there's no issue, commit bodies for the summary, unverified links, and a base-branch gate. It stops when `origin/<base>` is missing after the fetch, and doesn't trust a remote-tracking ref for a branch origin no longer has. A read that fails is never an absence: when `currentPr`, `prMergeability`, or the issue lookup (`getIssue`, `findIssue`, the search) errors, sync says so and stops rather than open a second PR, call the branch mergeable, or file a second issue. It refuses on a [protected branch](#protected-branches), and adds no attribution of its own to commits or the PR block (the repo's instructions decide). `--no-catch-up` commits and pushes without merging or restacking onto the base. A sub-issue sync files follows the [ticket rules](#ticket-rules) create-tickets files by: its parent takes its priority and cycle (`tickets.parentFollowsSubIssues`, through `tickets.ts follow`), and it's recorded in the cycle's planning document with a `> Planning:` line (`tickets.planningDoc`); sync adds the blocker mark when the session says the work stops a customer, and with `tickets.assignOnSync` assigns the issue to whoever runs it on every remote pass. It keeps the name of the workspace it runs in in step with the issue (through the workspaces integration and `work.ts name`), even on the no-op gate, as [`tickets.workspaceName`](#ticket-rules) describes; `/dev-flows:sync workspace-names` and `workspace-sections` do that for [every open workspace at once](#every-workspaces-name-or-section-at-once), and nothing else. It also reads bitfab-dev's oldest `.bitfab-sync/linear-id` file. Before writing an issue's description, it puts each document link the Linear MCP shows as a `<document … />` tag back as the `[title](url)` link Linear stores (`sync.ts description`, as start-work's `branch-line` and create-tickets' `planning-line` do too), so a write through the API doesn't garble it, and an earlier garbled one is repaired; it finds its last-synced line however Linear stored its emphasis (`*Last synced: …*`), so the old one doesn't stay beside the new. |
| `/dev-flows:start-ticket-queue [--priority <ranks>] [--limit <n>] [--section <name> \| --section-by-rank \| --no-section] [--workspaces <entry>] [--no-linked] [--no-teammate-prs]` | Goes through your open issues that have no pull request, workspace, or git worktree yet (and no open sub-issues), or whose pull requests are all a teammate's ([Work off a teammate's pull request](#work-off-a-teammates-pull-request)), in the order `tickets.queueOrder` sets (by default the ones whose title has the blocker mark, `tickets.blockerMark`, first, then most urgent first, then the most recently filed), and asks about each one, showing when it was filed and who filed it: start it (through `/dev-flows:start-work`, which files its workspace in its priority's sidebar section), skip it, close it, or stop. A start runs in a background subagent, so the next question comes in the same turn; its result is told with a later question or in the report, which waits for every start still running. Starts running side by side keep their files apart (`--run`) and take the repo's lock on opening workspaces (`work.ts lock`) one at a time, so they don't fetch, branch, or make a section at once. Lists them with the issue tracker's `assignedIssues` op, including a read-only tracker's (one at `link`, whose issues can be started or skipped but not closed) unless `tickets.queueLinked` is false or `--no-linked` is given. A workspace on an issue counts wherever it is: Superset's are read across all its projects, so an issue started in another project isn't offered again. Each issue starts in the repository its work lands in, read once per run from the workspaces integration's `repositories` op: the one repository the issue names, else the one `tickets.repositories` maps its tracker project to, else the one checkout holding the paths it names (`work.ts list` ends each `TICKET` line with it), else the one where the code it names lives. The question shows that repository, an answer naming another starts it there, and an issue whose repository is unclear is asked about instead of opening here; a repository other than this one is passed to start-work as `--workspaces-repository`, so the workspace is named, branched, and started by that repository's config, while this one's decides the queue. |

## `.agent-flows/config.json`

The repo's shared dev configuration, committed so the whole team uses the same values. It holds configuration only (ids, slugs, branch names): no secrets, and nothing that points at one. Credentials stay with each integration's own CLI, MCP server, or environment.

Commands find this file from anywhere in the checkout, and from inside its git dir (where flows keep their own files): the work tree that git dir belongs to, a linked worktree's own. When there's none, or it's invalid, the ones that work by the team's settings (`work.ts`, `tickets.ts`, and `sync.ts`) stop with an error naming where they looked, instead of going on with the defaults.

Configure writes it only when its content changes; a different layout or key order doesn't count. After a write it formats just that file with the repo's installed Biome (`biome.json`) or Prettier (`.prettierrc*`, `prettier.config.*`, or a `prettier` key in `package.json`), so a lint fix that formats JSON doesn't undo it. Without one, or when the formatter isn't installed or fails, the file keeps the plain two-space layout.

```json
{
  "version": 3,
  "repo": { "baseBranch": "main" },
  "integrations": {
    "github": { "owner": "acme", "repo": "web" },
    "linear": { "teamKey": "ENG", "project": "Web app" },
    "jira": { "site": "acme.atlassian.net", "projectKey": "SUP" },
    "vercel": [
      { "name": "web", "project": "prj_web", "directory": "apps/web" },
      { "name": "docs", "project": "prj_docs", "directory": "apps/docs" }
    ],
    "sentry": { "org": "acme", "project": "web" }
  },
  "skipped": ["integrations.posthog"]
}
```

### Several tracker projects

A Linear or GitHub entry's `project` is the default project new issues go in. `projects` lists the others the repo's work goes in, each a name or a name with the paths whose changes belong to it:

```json
"linear": {
  "teamKey": "ENG",
  "project": "Platform",
  "projects": ["Infra", { "name": "Mobile", "paths": ["apps/mobile/**"] }]
}
```

Sync files a branch's new issue in the project whose `paths` match the most of the branch's changed files (the first listed on a tie), else in `project`. Name another one with `--tracker-project` (`/dev-flows:sync --tracker-project Infra`) or in words ("this is in Infra") and sync files the issue there, or moves it there when it's already in a project; after that, the issue keeps its project. create-tickets matches the project the notes name against these first, and looks for duplicates in all of them.

### Protected branches

`repo.protectedBranches` lists branches besides the base that no flow works on directly, such as a production branch the base is promoted to (`"repo": {"baseBranch": "dev", "protectedBranches": ["main"]}`). Sync's survey refuses on one, rather than treat it as a feature branch and commit to it, merge the base into it, and push it; ready, finish, and cancel refuse there too, as they do on the base. Only the branches listed count: the host's default branch isn't added on its own, since in most repos it is the base.

### Attribution

`repo.attribution` says whether commits and pull requests the flows write carry attribution (a `Co-Authored-By:` trailer, a generated-by line). `instructions` (the default) follows the repo's agent instructions and the instructions the session runs under, so a host that asks for a trailer gets one. `none` writes none, whatever the session's instructions ask, for a repo whose rules forbid it; sync says in its report when it left one out.

### Local override

For a repo whose config isn't yours to change (someone else's, or one without a config at all), or settings only you want, `/dev-flows:configure local` writes to this machine's override instead: `<git common dir>/agent-flows/config.json`, shared by the repo's worktrees and never committed. It's the same format, and its `"override"` key says how it applies:

- `"merge"` (the default, and left out of the file): layered over the committed file. Each section it sets is laid over the committed one field by field (`"integrations": {"orca": {"agent": "codex"}}` changes only the agent new workspaces start, for you), a section configured as a list is replaced whole, and each in its `skipped` is dropped; everything else follows the committed file as the team changes it. `configure.ts show` lists the sections it changes as `overridden`.
- `"replace"` (`/dev-flows:configure replace`): the override is the whole config, and the committed file is ignored. Switching to it starts from the config as it reads at that moment, so you begin with a copy of the team's, but their later changes no longer reach you.

Every flow reads the result. The script form is `configure.ts write --local`, with the same patch on stdin as `write`; `null` there removes a section from the override (merged, the committed one applies again). `--replace` or `--merge` switches how it applies, and is remembered in the file; with no changes to make, pass `{}`. A write must leave a valid config once the override is applied, never touches the committed file, and isn't formatted (the override is outside the repo, in plain two-space JSON).

### Capabilities and integrations

Skills never name a vendor. They ask for a **capability** (`sourceControl`, `issueTracker`, `codeReview`, `workspaces`, `browser`, `design`, `deployments`, `database`, `errorTracking`, `analytics`, `featureFlags`, `chat`, `stacking`, `sessions`; see [`src/config/capabilities.ts`](src/config/capabilities.ts)) and use **every** integration the repo configured for it. A repo can have none, one, or several (Linear and Jira above are both issue trackers), and an integration can provide more than one capability (PostHog provides `analytics` and `featureFlags`).

Most integrations can also be configured **more than once**, like one Vercel project per app in a monorepo (`multiple: true` on the spec). The entry is then a list of instances, each with a unique `name`. Skills see one entry per instance, and `get integrations.vercel.directory` reads as one `{name, value}` per instance. Detection proposes a list when it finds several (one linked `.vercel/` per app). For an integration already configured, it fills only the instance it matches by required fields (a different project id is another instance, not a conflict), offers the rest as `plan.moreInstances`, and never edits a list. Instance names use lowercase letters, digits, `.`, `_`, and `-`.

A capability declares the **ops** skills call through it: for `sourceControl`, things like `prDiff` and `currentPr`, each with the contract a provider must meet. Each integration implements those ops, as a command or prose, once per way it can be reached: its MCP server (`mcp`), its CLI (`cli`), or its HTTP API with a token from an environment variable (`api`). An op that doesn't depend on that (a URL shape) is a single string, and one the tool has nothing for is `{ unsupported: "<why>" }`, so skills skip what needs it and say why rather than improvise (Jira and GitHub have no planning document for `recordNotes`). Skills read them when they run, since the shipped skill is the same for every repo:

```
configure.ts integrations sourceControl [--optional]
→ {"integrations": {"sourceControl": [{
    "integration": "github", "values": {...},
    "access": {"mcp": {"server": "GitHub"}, "cli": {"bin": "gh", "installed": true, "ready": true, ...}, "api": {"token": "GITHUB_TOKEN", "ready": false, ...}},
    "ops": {"prDiff": {"mcp": "The GitHub MCP's ...", "cli": "`gh pr diff <N> --repo acme/web`", "api": "`curl ... $GITHUB_TOKEN ...`"}, ...}
  }]}}
```

**Adapters** run an op as code instead of prose, for lookups that need exact filtering, paging, or several calls (Linear's `findIssue`: the MCP's search is fuzzy and paginated, the API's filter is exact; its `searchIssues` ranks with the API's own search, and `recentIssues` reads every open and recently closed issue in one call; with `mention` set, a shared workspace's searches cover every team and its `assignedIssues` only the issues that name the product; GitHub's and GitLab's `checks` read every page of a commit's checks into the one shape `ready.ts ci` reads; Graphite's `downstack` reads the parents Graphite records rather than parsing `gt log`, and its `prUrl` builds the Graphite link from the host's; Superset's `workspaces` reads `superset ws list` into the rows start-work takes, with each workspace's whole section name whether `tags` comes as a string or a list; GitHub's [stacking ops](#stacking-on-github) read and record pull-request-base stacks). An adapter is TypeScript, Node built-ins only, run by `src/commands/adapter.ts`:

```ts
// .agent-flows/adapters/linear.ts in your repo: adds ops, or replaces the plugin's
export const adapters = {
  findIssue: {
    needs: "api",          // runs only when the API token is set ("cli": the CLI is signed in)
    args: ["branch"],      // passed as --branch <value>
    async run({ values, args, token, fetch }) {
      // values: the entry's config; token: from its token variable
      return { issues: [] } // printed as JSON
    },
  },
}
```

Built-in adapters live next to their integration, in `src/integrations/<id>/adapter.ts`, and are listed on the integration's spec (`adapters: { findIssue }`); a repo's file replaces them op by op. An op with an adapter gets a `script` variant first, `node ".../adapter.ts" run <integration> <op> --<arg> <value>`, which exits 3 when it can't run on the machine (no token, no CLI) so the skill moves on to the next variant, 2 when the integration isn't configured or `use` leaves the op's capability out. A repo adapter that fails to load, or names an op its integration doesn't have, is reported as a warning and skipped.

**What the team uses an integration for is in the config**, under `use`: per capability the integration provides, a level, or `true` for a capability without levels. Levels go least first, each including the ones before: `sourceControl` is `read` (evaluate) or `write` (sync pushes and edits draft PRs; ready also marks them ready and resolves review threads; finish lands them), `issueTracker` is `link` (link a branch's existing issue) or `track` (also file one per branch and keep it in step), `errorTracking` is `link` or `resolve` (also resolve on merge), `design` is `read` (prototype's mockups take the design system's look) or `write` (prototype also puts mockups there). A capability left out isn't used (`"posthog": {"projectId": "1", "use": {"featureFlags": true}}`). Flows never go past the level, and `integrations` returns it as each entry's `level`. Without `use`, flows assume each capability's `defaultLevel` (`write`, `link`, `link`), and configure asks, except for a capability an integration provides only on opt-in: GitHub's `issueTracker` is used only when `use` names it (`"use": {"sourceControl": "write", "issueTracker": "track"}`), since most repos on GitHub track issues in Linear or Jira; its `deployments` and [`stacking`](#stacking-on-github) are opt-in too. It's a new key, not a format change: an older plugin warns about it and keeps it.

**Access is decided per machine, at run time, never in the config.** The script checks each configured integration's CLI (on `PATH`, and signed in by its `auth` command) and API token variable (set or not; it never reads the value into its output). Only the agent can see its MCP servers, so it checks those itself. For each op a skill uses the first variant that works here: MCP, then CLI, then API. A later one is a backup: when the chosen way fails on the way in (an MCP server that errors or asks to sign in, a signed-out CLI, an API answering 401, 403, 429, or 5xx), the skill moves on to the next, after checking that a failed write didn't land anyway; a failure from the integration itself (not found, a rejected value) doesn't fall back. When none works, it says what would fix it instead of improvising. An API variant writes the token as `{token}`, filled in as a shell expression for wherever it lives, so the secret never passes through the agent.

**So are ids a local app makes.** Orca's id for a repository, and Superset's project, are made by the app on each machine when someone adds the folder to it, so the config holds neither. When a flow asks for the integration, the script finds them where it runs: Orca's from the pane the session runs in (`$ORCA_WORKTREE_ID`), else the entry of `orca repo list --json` at the main checkout, else the one whose remote is origin; Superset's from `superset projects list --local --json` the same way. When the app hasn't added this repository, the integration comes back with a `problem` saying how to add it (`orca repo add --path <main checkout>`), and flows don't guess another repository. Config version 5 drops the `repo` and `project` fields older versions recorded. Conductor's `projectId` belongs to a Conductor organization, so it stays as an optional shared value: flows use it when this account can see it, and otherwise find the project whose repository is origin.

Configure keeps other personal values out too: it detects the `upstream` remote's repository over a fork's `origin`, records a worktree directory relative to the checkout or from `~`, and leaves out a Vercel team that's a personal account. A committed value that still looks personal (a path in someone's home folder, a Slack DM as the channel) is a warning. A personal preference such as an integration's `agent` goes in the [local override](#local-override), which can set just that field.

**Where a token lives is per machine too**, so configure asks rather than guessing: an environment variable, a file holding just the token, or a command that prints it (a password manager). `configure.ts token linear --file ~/.config/linear-key` records the answer (`--env NAME`, `--command '...'`, `--clear`) in `<git common dir>/agent-flows/local.json`, shared by the repo's worktrees and never committed. It holds where the token is, never the token. Without a recorded source, flows fall back to the integration's usual variables (`LINEAR_API_KEY`). An integration configured more than once on separate accounts (a second Linear workspace searched read-only, at `use` `link`, with `mention` narrowing it to issues that name the product) records each instance's own: `configure.ts token linear:<instance> --env OTHER_KEY`. An instance without its own uses the integration's. `access.api` reports the `source` (`file /home/me/.config/linear-key`), whether configure recorded it, and the `expression` ops splice in (`$(cat '/home/me/.config/linear-key')`); adapters get the token itself. `configure.ts detect` reports the same `access` for every integration, and configure offers the ones this machine can already reach (MCP connected, CLI signed in, token set), even with no sign of them in the repo; the ones you decline are skipped so they aren't offered again.

`{field}` in an op is filled from the integration's config (`{field:encoded}` URL-encodes it), and `<N>`-style placeholders are left for the skill. Since each instance gets its own filled-in ops, an op has to name the repo or project it acts on (`gh … --repo {owner}/{repo}`, `glab … -R {project}`) rather than rely on the current directory. With no integration for a capability, it exits 2 with `{"configured": false}` and the skill sends you to `/dev-flows:configure <capability>`. With `--optional`, it returns an empty list instead, for skills that can carry on without that capability.

A capability can be **exclusive** (`exclusive: true` on its spec): at most one entry may be used for it, and the config is invalid with two. `stacking` is, since two stacking tools would each record a different parent for the same branch.

### Custom integrations

A tool this plugin doesn't ship (an in-house deploy script, a tracker of your own, an internal CI) can still fill a capability, defined in the config itself rather than in the plugin. An entry at `integrations.<id>`, where `<id>` is no built-in integration's (lowercase letters, digits, and `-`), with a `custom` object is a custom integration:

```json
"integrations": {
  "acme-deploy": {
    "custom": {
      "name": "Acme Deploy",
      "purpose": "Our deploy pipeline",
      "access": {
        "cli": { "bin": "acme", "auth": ["acme", "whoami"] },
        "api": { "base": "https://deploy.acme.dev/api", "token": ["ACME_DEPLOY_TOKEN"] }
      },
      "provides": {
        "deployments": {
          "deployment": {
            "cli": "`acme deploy status --app {app} --sha <sha> --json`, mapped to the op's shape",
            "api": "`curl -fsSL -H \"Authorization: Bearer {token}\" \"https://deploy.acme.dev/api/apps/{app}/deployments?sha=<sha>\"`"
          }
        }
      },
      "fields": [{ "key": "app", "description": "The app's name in Acme Deploy", "required": true }]
    },
    "app": "web"
  }
}
```

It conforms to the same capability contracts the built-in integrations implement. `configure.ts capabilities [<capability>...]` prints them: each capability's ops with the contract each must meet, its levels, whether it's exclusive, and the built-in integrations that provide it. Once the config is checked, the entry joins the registry, so `configure.ts integrations deployments` returns it exactly like a built-in one, with its values, how this machine reaches it, its filled-in ops, and its `level`; flows can't tell the difference. The rules, checked on every read and write (the write prints each break and refuses):

- **`custom`** takes `name` (required), `purpose`, `access`, `provides` (required), and `fields`, nothing else.
- **`access`** is the same as a built-in's: `mcp` (`{"server"}`, the name its tools show up under), `cli` (`{"bin", "auth"}`, `auth` a command starting with `bin` that exits 0 only when signed in), and `api` (`{"base", "token"}`, `token` the environment variables that may hold the token). Leave it out for ops that need no access of their own (a URL shape, a repo script).
- **`provides`** names capabilities that exist, and under each, only ops that capability declares. An op is a string (the same however it's reached), an object of one way per access kind the integration declares (`{"cli": "...", "api": "..."}`), or `{"unsupported": "<why>"}`. An op it leaves out reads as unsupported, so flows skip what needs it and say so. A `script` variant isn't written here: it comes from an adapter (below).
- **`{token}`** goes only in an `api` variant, and becomes a shell expression for wherever the token lives, as for a built-in.
- **`{field}`** names one of `fields`, or a value the entry sets (each value the entry sets is a field too). One that may be unset needs a default, `{field|default}`; required ones are enforced.
- **Values** are strings of letters, digits, and `_ . @ : / + = , ~ -`, since ops run as shell commands from a committed file.
- **`use`** works as for any integration, and an exclusive capability stays exclusive across built-in and custom entries alike. A custom integration is configured once, not as a list of instances.

A repo **adapter** works for a custom id too: `.agent-flows/adapters/acme-deploy.ts` adds a `script` variant to the ops it covers (even one the config leaves out), run by `adapter.ts run acme-deploy <op>`. `configure.ts token acme-deploy --env NAME` records where its token is, and `get integrations.acme-deploy.app` reads its values. `configure.ts show` lists the custom ones as `custom`, and `/dev-flows:configure` offers to define one when the team uses a tool no built-in integration covers. A tool more than one repo would use is worth [adding to the plugin](#adding-an-integration) instead, where detection and the registry tests cover it.

### Stacking on GitHub

A repo that stacks plain pull requests, each based on the branch below it, without a stacking tool, opts GitHub into `stacking`: `"github": {"owner": "acme", "repo": "web", "use": {"sourceControl": "write", "stacking": true}}`. It's off unless `use` names it, and can't be on next to Graphite (configure recommends it only when no other stacking integration is configured or detected and open pull requests are based on other branches). Its ops are adapters in [`src/integrations/github/stack-adapter.ts`](src/integrations/github/stack-adapter.ts), `gh` and git only:

- **`parent`**: the base of the branch's open pull request, when that base is `repo.baseBranch` (not stacked) or heads an open or merged pull request itself: the pull request wins over a parent recorded in git config (`branch.<branch>.stackParent`, the key bitfab-dev's `branch-parent.sh` writes, so its records carry over), so one retargeted by hand stays where it was put, and the op reports the record it `overrode`. The record still wins when its parent merged (the host moved the pull request when it landed, and sync still has to move the branch off it), or when the pull request's base is no stacked branch at all (one opened against the wrong branch: `submit` retargets it). Before there's a pull request, the record, else the branch it was created from (git's reflog) when that one has an open pull request. A record answers when the host can't be read. `track`, `submit`, and `reparent` record it, and `track` retargets an open pull request to match; a parent that's `repo.baseBranch` clears the record.
- **`restack`** merges `origin/<parent>` in by default, so the push stays a plain one. With `sync.catchUp` `rebase`, it first folds in commits pushed to the branch from elsewhere (a fast-forward when the branch has nothing the remote lacks, else a cherry-pick of each one), then rebases onto `origin/<parent>`, and records the remote tip it read so `submit` may force-push over exactly that tip. Each branch above it then rebases onto the rewritten one when it restacks. `mergeStack` lands the stack with merge commits either way, each pinned to the head that was pushed. **`reparent`**, for a parent that already merged, retargets the pull request and replays only the branch's own commits (those after the landed parent's last commit, its merged pull request's head) onto the parent's base; it records the remote tip it replaced, and **`submit`** force-pushes with a lease on exactly that tip, never otherwise (and never after a restack by merge). `submit` also opens the draft pull request against the parent, or retargets one whose base the record won over (a merged parent's, or a branch that isn't stacked), and records the parent it pushed for.
- **`downstack`** reads every open pull request's base in one call; **`mergeStack`** lands the chain bottom first: each pull request marked ready, retargeted to `repo.baseBranch`, merged with a merge commit pinned to its pushed head (`--match-head-commit`), and waited on until it's merged, then deletes the remote branches below that nothing targets. It refuses before merging anything when a branch's local and remote heads differ.

Cancel refuses on a branch any open pull request is based on (the source-control `childPrs` op), stacking tool or not, and on a list it couldn't read.

### Sync's format

The optional `sync` section changes how sync writes, for a team whose PRs another tool also syncs. Each field it sets wins; for the rest, a branch keeps the format sync last wrote it in (recorded with its state, or bitfab-dev's for a branch that tool synced), and a new branch gets sync's own. Configure proposes bitfab-dev's when the checkout shows it in use (`bitfab-internal/bitfab-dev` tracked, `.bitfab-dev/` ignored, or a `.bitfab-dev/state.json`):

```json
"sync": {
  "linkLabels": "integration",
  "errorVerb": "Fixes",
  "prTitle": "{issueId}: {title}",
  "blockMarkers": false,
  "catchUp": "rebase"
}
```

- `catchUp`: how sync, and ready through it, catches a branch with no stacking integration up to its base. `merge` (the default) merges the base in, so a push never needs force. `rebase` keeps history linear, as bitfab-dev's sync does: sync first reads the branch's remote tip (`sync.ts upstream`) and cherry-picks any commits pushed there from elsewhere, then runs `git rebase origin/<base>`, which replays only the branch's own commits, and pushes with `--force-with-lease=<branch>:<the tip it read>`, so the push can replace only that tip, never work pushed since. A refused lease means reading the tip again and redoing the catch-up, never a plain force. A stacking integration's `restack` decides for stacked branches; GitHub stacking's follows this setting.
- `linkLabels`: `capability` (the default: `> Issue:`, `> Errors:`) or `integration` (each line named for its integration: `> Linear:`, `> Sentry:`).
- `errorVerb`: a word that starts each error line (`> Sentry: Fixes WEB-4P (...)`).
- `prTitle`: a title template, with `{issueId}` and `{title}` the issue's, and `{summary}` a summary of the change in the repo's title convention: `"{summary} ({issueId})"` gives `fix(auth): keep the session on refresh (ENG-42)`. A branch with no issue gets just the summary. Unset, the title follows the repo's convention.
- `linkStyle`: `url` writes the PR body's issue line as the issue's bare URL (`Issue: https://...`, or named for the tracker with `linkLabels` `integration`) instead of `[<ID>](<URL>) <title>` (`link`, the default).
- `timezone`: the IANA time zone of the `_Last synced_` line's time, shown by its short name (`America/Los_Angeles` gives `2026-11-04 09:12 PT`, the zones with no short name an offset like `GMT+1`). Unset, UTC.
- `quoteLinks`: `false` writes the PR body's link lines plain (`Issue: …`) instead of quoted (`> Issue: …`). The issue's own lines stay quoted, since sync finds a branch's issue by its `> Branch:` line.
- `prSections`: the headings of sync's sections in the PR body, in order (`["Summary", "Verification"]`), in place of the repo's PR template or Summary and Test plan. Sync fills a summary heading with the summary, a test or verification heading with what proves the change works (the commands run and what they showed), and any other with what its name asks for.
- `blockMarkers`: `false` writes sync's part of the PR body without its `<!-- agent-flows:sync -->` markers, bounded instead by the link lines on top and the `_Last synced_` line, which is how bitfab-dev's sync finds its own.
- `prLinkLine`: `false` leaves out the tracker's `Fixes <ID>` or `Part of <ID>` line, for a tracker that links through the issue line or the title alone.
- `noIssueLine`: with no issue, still write the issue line with this text after its label (`"none"` gives `Linear: none`); unset leaves the line out.
- `footer`: `false` leaves out the `_Last synced_` line. Only with `blockMarkers` on: without markers that line is where sync's part ends, so sync writes it anyway.
- `commitBodies`: `true` hands sync each commit's whole message, not only its subject, so a repo whose commits carry a `Verification:` section gets it in the PR (up to 20 commits and 8,000 characters).
- `linkUnverified`: `true` links an issue ref the branch, PR title, or argument names even when a tracker at `link` can't load it (a token for another workspace, an outage), marked unverified in the report, instead of linking none.
- `moveWorkspaceSection`: `true` has every sync also move the workspace it runs in to its issue's priority section when it sits in another priority's. Unset, it stays where it is. `/dev-flows:sync workspace-sections` [moves workspaces](#every-workspaces-name-or-section-at-once) either way, ones in no section included, since running it asks for that.
- `linkNotFound`: with `linkUnverified`, `true` also links a ref the tracker says doesn't exist (never one it says is archived), for a machine whose tracker answers for another workspace than the ref's, where every lookup comes back not found.
- `beforeAfter`: `false` leaves the **Before** and **After** of changed behavior out of the PR's summary.
- `requireBase`: `true` stops sync on a pull request that targets neither `repo.baseBranch` nor its stack parent, as finish does, for a repo whose host default branch isn't the base.

Sync finds a branch's issue in the PR title wherever `prTitle` puts `{issueId}` (at the start, or at the end in `({issueId})`), and in the issue line in any form it writes it (quoted or plain, linked or a bare URL). It stops when `origin/<base>` is missing after its fetch, rather than reading the branch as synced, and asks origin whether the branch still exists before trusting its remote-tracking ref, so commits on a branch deleted on the host don't read as pushed.

**Moving from another sync tool.** `adoptState` and `adoptHeader` take over branches another tool synced, the way sync does bitfab-dev's on its own:

```json
"sync": {
  "linkLabels": "integration",
  "quoteLinks": false,
  "prSections": ["Summary", "Verification"],
  "prTitle": "{summary} ({issueId})",
  "adoptState": ["{gitDir}/other-tool/state.json"],
  "adoptHeader": "^Linear\\s*:"
}
```

- `adoptState`: that tool's per-branch state files, read once for a branch sync hasn't synced yet, for the issue it linked (JSON with `branch`, and `linearId` or `issueId`). `{gitDir}` and `{gitCommonDir}` are the worktree's git dirs; other paths are relative to the worktree root. Unlike bitfab-dev's file, finding one doesn't switch the branch to bitfab-dev's format: the fields above say how this repo writes.
- `adoptHeader`: a regular expression for the link lines that tool puts on top of a PR body. A body whose first line matches is that tool's: sync replaces those lines, and its sections with the same headings as sync's, instead of adding a second copy above them. Other sections stay.

### Finish's gates and deploy watch

The optional `finish` section, beside `issueOnMerge` and its hooks, sets how strict finish is, how it syncs, and whether it watches what it deployed:

```json
"finish": {
  "requireAllChecks": true,
  "unresolvedThreads": "bots",
  "blockingReviewers": ["github-advanced-security"],
  "requireClean": true,
  "runReady": false,
  "ciTimeout": 45,
  "catchUps": 5,
  "sync": "remote",
  "watchDeploy": true,
  "deployTimeout": 40,
  "deployLogLines": 120
}
```

- `requireAllChecks`: wait on every CI check and refuse while any failed or was cancelled. By default finish waits on the checks the base requires and lets the host decide which failures block. `ready.ignoreChecks` still leaves its checks out.
- `unresolvedThreads`: `allow` (the default) leaves review threads to the host's rules; `bots` refuses while an automated reviewer's thread is open (people's are listed, not blocking); `all` refuses while any thread is open.
- `blockingReviewers`: logins whose unresolved threads refuse the merge whatever `unresolvedThreads` says, for a repo where only one reviewer's threads should block: `["github-advanced-security"]` with `unresolvedThreads` left at `allow` blocks on CodeQL's alerts alone. Matched against a thread's first comment's author, case aside, with or without `[bot]`.
- `requireClean`: refuse uncommitted changes even when there's no pull request yet. By default finish then runs sync, which commits them; with this, the dirty-tree gate runs first, so nothing uncommitted rides along.
- `runReady`: `false` never runs `/dev-flows:ready loop` from finish. By default finish runs it on a branch ready has never run on, in place of its own sync, and stops unless it ends green; the `no-ready` argument skips it for one run.
- `ciTimeout`: minutes finish waits for CI on the commit it lands (default 30). `ready.settleGrace` and `ready.requireChecks` apply to this wait too. `0` reads CI on that commit once instead of waiting, and stops while any check it would wait on is pending, for a team that lands only what CI already passed (run finish again once it settles). A catch-up then stops at the same point, since the new head's CI has only started.
- `catchUps`: how many times one run catches the branch up when the base moved while it waited on CI (default 3). When the host says the branch is behind its base (or conflicting with it), finish runs `/dev-flows:sync` (or `/dev-flows:ready loop` when it ran ready this time), which takes in the base and pushes, then runs the `beforeCi` hooks, the evaluation gate, the CI wait, the review threads, and the merge state again on the new head; the report lists each catch-up's base commit. `0` stops for you to sync, as `sync: remote` always does. A stack never catches up inside finish (restacking pushes every branch in the chain, and finish waited on CI for only the top one), and a catch-up that had to resolve a conflict stops once it has pushed, so a person sees the resolution before it lands.
- `watchDeploy`: after the merge, read the commit it landed (the source-control `mergeCommit` op) and follow each `deployments` integration's `deployment` of it until it succeeds or fails, reporting its steps. A failed deploy leads the report; finish never redeploys, rolls back, or reverts. Vercel and Railway deploy through their own integrations; for a repo GitHub Actions deploys, opt GitHub in and name the workflow: `"github": {"owner": "acme", "repo": "web", "deployWorkflow": "deploy.yml", "use": {"sourceControl": "write", "deployments": true}}`. Skipped steps (a migration job when nothing changed the schema) are listed apart from failed ones.
- `deployTimeout`: minutes the deploy watch waits before reporting the deployment still pending (default 30). It polls every 30 seconds for the first 5 minutes, then every minute.
- `deployLogLines`: when the deployment fails, the last this many lines of each failed step's log (the source-control `checkLog` op, reading GitHub Actions jobs) lead the report. Unset, the report gives the failed steps and the run's link only.
- `sync`: `full` (the default) runs the whole sync before the CI wait, catching the branch up to its base and pushing. `remote` refreshes only the pull request and its issue, so finish pushes nothing: unpushed commits stop it, and a branch that's behind or conflicting stops at the host's merge state, for you to run sync (and CI, and any review) first. Use it when a catch-up push inside finish would start a long CI run or move the commit a review recorded.
- `requireEvaluation`: `pass` or `flag`, the verdict [evaluate's record](#evaluates-record) must hold for the commit that lands. With none recorded for that commit, finish runs `/dev-flows:evaluate record` and gates on its verdict.
- `evaluateWith`: a front end's own review to run there instead of evaluate (`review` runs `/<plugin>:review`), for a team whose review is its own command. It must record its verdict as evaluate does: `evaluate.ts scope --base <ref>` says what to review (a delta, or `carry` when nothing moved), and `evaluate.ts record --base <ref> --scope <scope> --verdict <pass|flag|stop> --summary-file <file>` records it for the gate.

### When there's nothing to land

A task can need only reading and tracker comments: its branch has no commits, and the host won't open a pull request for it, so there's nothing to merge, but the worktree may still hold what the repo set up for it (a database branch, a dev daemon, a marker for the workspace app). Finish handles that too. Before its gates, pre-flight checks whether the branch has anything to land:

- no open pull request (none, or one already merged or closed; `branchPr`),
- nothing uncommitted (`git status --porcelain`, untracked files included),
- no commits ahead of the base (`git rev-list --count origin/<base>..HEAD`),
- and nothing on the remote branch the base lacks (`origin/<base>..origin/<branch>`).

When all four hold, finish runs in mode `cleanup` instead of merging, without asking: it moves the issue to done, deletes the remote branch (unless branches are stacked on it), stops the dev server `/dev-flows:server` started, and runs the repo's teardown as the `finish.cleanup` hooks. Unset, those are the `cancel.after` hooks, the teardown cancel runs, so a repo whose cancel already tears a worktree down needs no change; their `modes` filter is ignored, since cleanup stands in for every way cancel tears down (a `force`-only hook, for a workspace teardown script, runs too). Set `finish.cleanup` when cleanup should differ from cancel's teardown (`[]` for none). The `finish.after` hooks don't run in this mode, since they're written for a merge (some refuse without one), and the general `after` hooks run with `--mode cleanup`, so one can filter on it (`"flows": ["finish"], "modes": ["cleanup"]`).

It never pushes an empty branch, opens a pull request, or merges, and it leaves the local branch and worktree alone, as after a merge. Anything to land (uncommitted changes, unpushed commits, an open pull request) goes the usual way, through sync and the gates, and is never thrown away. `/dev-flows:finish cleanup` asks for the cleanup alone: it stops, naming what's there, rather than land anything.

**The issue moves to done.** Running finish says the work is finished, so finish completes the branch's issue as it does after a merge, and resolves the errors linked to the branch, as far as each integration's level allows: an issue moves only in a tracker at `track` (at `link`, the report says it's still open), and errors resolve only at `resolve`. `finish.issueOnMerge` applies like this:

- `close` (the default) and `tracker`: finish moves it. With no merge, the tracker's own integration never would.
- `leave`: finish leaves it.

An issue already done or canceled stays as it is, and finish never cancels one: that's `/dev-flows:cancel`, for abandoned work. When the branch's pull request already merged (a finish that stopped partway, or a merge on the host), the usual close-out runs instead, `/dev-flows:sync remote`, and `tracker` leaves the issue to the tracker, which saw that merge. The report gives the issue's id, link, and state.

### Ready's checks

The optional `ready` section names the commands ready's local cleanup runs, from the repo root, for a repo whose check is one command or its own script, the steps ready skips, the CI checks it ignores or holds out for, and how long and how often it waits on CI. Unset, ready runs each touched package's own scripts (fix scripts, then lint and type checks, the relevant tests, and a build), as the repo's agent instructions say, runs every step, and waits on every CI check:

```json
"ready": {
  "fix": ["bun run lint:fix"],
  "checks": ["bun run validate", "./scripts/affected-tests.sh {base}"],
  "skip": ["tests"],
  "ignoreChecks": ["Vercel*", "codecov/*"]
}
```

A Python repo, whose tools take files:

```json
"ready": {
  "fix": ["uv run black {files:*.py}"],
  "checks": ["uv run flake8 --select=F821 {files:*.py}"],
  "tests": "uv run pytest {tests}",
  "requiredChecks": ["tests-passed"],
  "ciTimeout": 25,
  "maxPasses": 5,
  "settleGrace": 20,
  "requireChecks": true,
  "rollupChecks": ["tests-passed"]
}
```

- `fix`: commands that fix the tree in place (formatters, lint autofixes, generators), run before any check.
- `checks`: commands that verify the branch, in order. None may deploy, publish, migrate, or write to a shared service. Ready runs `fix` and `checks` before its first push, and again before every CI fix push, so a fix can't trade one failure for another.
- `tests`: a command for the tests the branch touches, run after `checks`. Ready picks the relevant test files (the ones that changed, the ones next to changed files, the ones importing them) and puts them in place of `{tests}`, shell-quoted; with none, it skips the command. It runs even with `checks` set, which otherwise replace ready's related-tests step.
- `{base}` in any of them is the branch's merge base, for a script that picks the checks a branch needs. `{files}` is the changed files that still exist (committed, uncommitted, and untracked), shell-quoted, and `{files:<glob>}` the ones matching a glob, where a glob without a `/` matches the file name (`{files:*.py}`). A command whose `{files}` matches none is left out of the run, and the report says so.
- `skip`: steps ready skips on every run: `cleanup` (what must change with the branch), `tests` (writing tests for new behavior), `fix` and `checks` (the local commands), `local` (all four), `ci` (waiting on CI and fixing it), `reviews` (automated reviewers' threads), `all` (every step, so ready only commits, publishes, and syncs). A step it doesn't know stops the run, so a typo can't quietly run what it meant to skip.
- `ignoreChecks`: CI check names ready neither waits on nor fixes, such as a preview deploy or optional coverage. `*` matches any run of characters, case aside. With every check ignored, ready treats the commit as having no CI.
- `requiredChecks`: CI check names ready and finish hold out for: one named here and not on the commit yet counts as pending, so a quick check settling before a slow workflow registers can't read as green. Ready also gives the `checks` op the pull request's base, so a check the host's branch rules require is held out for the same way; this is for a check those rules don't name, or a repo without them. `*` works as in `ignoreChecks`. `ready.ts ci` reads it from the config, so finish's CI wait honors it too.
- `ciTimeout`: minutes a CI pass waits for the checks to settle (default 15).
- `settleGrace`: seconds the set of checks and their states must hold still, once none is pending, before ready and finish call it settled (default 0). For a repo whose gathering check registers a moment after the others finish.
- `requireChecks`: never read a commit with no checks as having no CI. By default, none within 3 minutes (or only ignored or optional ones) passes as no CI, and in a repo with no CI config (no `.github/workflows`, `.gitlab-ci.yml`, `vercel.json`, and the like) none after one 30-second poll does; with this, ready and finish keep waiting for one and time out instead.
- `rollupChecks`: checks that only gather the others' results (`tests-passed`, `ci-required`). Ready never fixes one itself; it works the failing checks underneath, and stops when the rollup is the only failure it can see.
- `maxPasses`: the most CI passes one `loop` run makes. On the last, ready waits and reports but pushes no more fixes. Unset, `loop` ends only on green, a stop, or a fix that didn't work.
- `fixPushChecks`: what ready reruns locally before each CI fix push. `all` (the default) reruns every fix and check command for every package the branch touches; `failed` reruns the fix commands on the files the fixes changed, then only the local command for each failed check the batch fixes (the lint of a lint check, the failing test files of a test check), in the packages the fixes touched, as bitfab-dev's ready did. For a repo whose full checks take too long to run before every fix push; CI still runs everything.
- `migrations` and `migrationCommand`: whether agents create the migration a schema change needs, and with what command. See [Database migrations](#database-migrations).

Configure proposes `fix` and `checks` when the root `package.json` has one script that runs the whole check: a `validate`, `check`, `verify`, or `ci` that chains others, preferring one that doesn't run the full suite (`validate` over a `check-all` that adds `test`). It reads that script one level down, through the scripts it calls, and proposes nothing when a step deploys, publishes, migrates, or seeds. `fix` gets the fix scripts it calls (`lint:fix`), else the repo's own, so fixes land before any check reads the tree. Since `checks` replaces ready's own related-tests step, a check that runs no tests gets the runner's changed-tests command (`bunx vitest run --changed {base}`, `jest --changedSince={base}`). The runner is the one the root depends on, else the one its `test` scripts run (through the scripts they call), else the one a tracked `vitest.config.*` or `jest.config.*` sets up, so a runner a shared stack package brings in is still found. When one of those names both vitest and jest, configure asks. A monorepo without such a root script keeps the per-package default. A Python repo with no such script (its dependencies in `pyproject.toml` or a `requirements*.txt`) gets its own tools: Ruff (`ruff format` and `ruff check --fix` as `fix`, `ruff check` as `checks`), else Black as `fix` and Flake8 as `checks`, each on `{files:*.py}`, and `pytest {tests}` as `tests`, run through `uv run`, `poetry run`, or `pdm run` when that lockfile is tracked.

A run's `--skip` and `--ignore-check` add to both lists; they never remove from them. `ready.ts plan` reads the section itself, like `sync`, and prints it as `commands`, `skip`, `ignoreChecks`, and `ci`; ready passes each pattern to `ready.ts ci` as `--ignore-check`, so finish's own CI wait still sees every check.

### Database migrations

What happens when a branch changes the schema and has no migration for it is the repo's policy, `ready.migrations`:

```json
"ready": {
  "migrations": "create",
  "migrationCommand": "bun run db:generate"
}
```

- `ask`: ready stops and tells you, and audit sets the finding aside. Neither creates a migration.
- `create`: ready generates it with the repo's own command, reads the whole file, and commits it with the branch, in its local cleanup or when a CI check finds it missing. Audit does the same and leaves it uncommitted, like its other fixes. They still stop when no generate command is clear, the command asks something the diff doesn't answer (a rename or a new column), or the file drops or rewrites data, could fail on existing rows, or needs a backfill.
- **Unset**, the repo's agent instructions decide: ones that explicitly tell agents to create the migration for a schema change are followed as `create`; anything else is `ask`. A value in the config always wins over the instructions.

`migrationCommand` is optional: without it, flows use the command the agent instructions name, else the package's own script. It must only write the file, not apply it.

**Whatever the policy,** no flow edits, renames, or deletes a migration that's already merged or applied anywhere but a local dev database (a correction is a new migration), or applies one to a shared or production database. One is applied to a local dev database only when the agent instructions say to.

Evaluate, which only reads, judges by the same policy: with `create` a committed migration needs no approval, and is judged by what it does. Finish follows it through the ready it runs. `ready.ts plan` prints the policy as `migrations`.

### Code review on request

The `codeReview` capability is an automated reviewer that reviews a pull request when asked, rather than on every push. Its integration is Claude Code's GitHub Action (`integrations.claude`): a workflow that runs `anthropics/claude-code-action` when a comment mentions `@claude`. Configure detects it from `.github/workflows`:

```json
"claude": {
  "owner": "acme",
  "repo": "web",
  "workflow": "claude.yml",
  "use": { "codeReview": "request" }
}
```

- `mention`: what wakes the workflow (its `trigger_phrase`), default `@claude`. `bot`: the login its replies come from, default `claude[bot]`.
- `use.codeReview`: `request` (the default) reviews only when a ready run passes `--review`; `every` reviews on every ready run, unless it passes `--no-review`. A review posts a comment on the pull request and costs a run, so it's never on by default.

Ready requests the review once per run, right after publishing, for the commit it pushed (`requestReview`), and reads it alongside the CI pass (`reviewResult`): the adapter finds the workflow run the comment started (the earliest one since the request on this pull request that didn't skip, since the workflow wakes on every comment and skips the ones without the mention), waits for it, and returns what the bot posted since. Mechanical findings are fixed in the same push as the CI fixes; judgment calls are handed back. Inline comments come through as review threads, like any bot's. A review that hasn't finished within the pass, failed, or never started (`missing`: check the workflow's trigger; `skipped`: the workflow woke for it and its condition turned it away, so check the mention it matches) is reported with its run, not a stop. `--skip reviews` turns it off with the rest of the review handling.

### Ticket rules

The optional `tickets` section holds how the team files and ranks work, for create-tickets, sync, start-work, and start-ticket-queue:

```json
"tickets": {
  "planningDoc": true,
  "blockerMark": "🛑",
  "dueDateRequired": ["high"],
  "ranks": ["Urgent", "P0", "P1", "P2", "Audit"],
  "priorityGuidance": "P0 is anything customer-facing that's broken. Audits are always the lowest rank. Follow-ups from a P0 stay P0 unless they're cleanup",
  "parentFollowsSubIssues": true,
  "subIssues": "ask",
  "estimateScale": [1, 2, 4, 8],
  "assignOnSync": true,
  "timezone": "America/Los_Angeles",
  "workspaceName": "{priority}/{category}: {title}",
  "linkedWork": "file",
  "queueLinked": false,
  "queueTeammatePrs": true,
  "teammatePrBranch": "stack",
  "queueOrder": ["most-urgent", "latest-due", "blocker", "blocks"],
  "repositories": ["Scenarios=noah-server"]
}
```

- `planningDoc`: each create-tickets run records the notes as written, and the issues filed from them, in a "Planning, week of <date>" document for the current cycle (the tracker's `recordNotes` op; one section per set of notes, replaced on a re-run), and every issue it files or updates gets a `> Planning:` line linking back. A new issue sync files is recorded the same way, in a section for its branch. Trackers with no such document mark the op `unsupported`, and create-tickets says so.
- `blockerMark`: the mark on the title of an issue that stops a customer. A plan item with `blocker: true` gets it, sync keeps it when it retitles and adds it when the session says the branch's work stops a customer, and start-ticket-queue takes marked issues first (where `queueOrder` puts `blocker`; by default ahead of every priority).
- `dueDateRequired`: priorities (on the tracker's scale: `urgent`, `high`, `medium`, `low`, `none`) whose issues need a due date. create-tickets won't file one without, unless it's a parent whose sub-issues carry the dates, and sync asks for one when it files the branch's issue at one of them or sets its priority to one (it never changes a priority people set, so it doesn't ask again later); an unattended sync writes the rest and reports the missing date. A due date before the issue's cycle starts is refused whatever this says.
- `ranks`: the team's names for the tracker's priorities, one each for `urgent`, `high`, `medium`, `low`, and `none`, in that order (default `Urgent`, `High`, `Medium`, `Low`, `No priority`). start-work files each new workspace in the sidebar section named after its issue's, start-ticket-queue shows them on each issue and takes them in `--priority` (`--priority urgent,p0`), and create-tickets takes one as an item's priority and shows both in its table (`high (P0)`). No two may be alike, and a tracker priority's own name (`High`) may only name that priority. configure reads them off a tracked prioritization doc (`TASK_PRIORITIZATION.md`, or any `*priorit*.md`) whose table maps each rank to a tracker priority (`| P0 | … | High (2) |`). `work.ts --ranks` still overrides them for one run.
- `priorityGuidance`: the team's own rules for ranking new work, in words, or the repo-relative file that holds them (`"docs/priorities.md"`), which create-tickets, and start-work filing from notes, reads and applies. start-ticket-queue files nothing, so it orders issues by the priority they were filed with. What decides a new issue's priority, first match wins:
  1. A rank the notes or the person give.
  2. This guidance, where it covers the work. It wins over the repo's agent instructions and the built-in rules, and the table marks the rank `(guidance)`, with the rule that decided it named beside the table and in the report.
  3. The built-in rules, for whatever the guidance says nothing about: clearly minor work is `low`, work that comes out of an issue takes that issue's priority, and anything else takes the default, unless the work itself plainly calls for another.

  An issue that already exists keeps its priority, and `parentFollowsSubIssues` can still raise a parent afterward. Write ranks by the names in `ranks` or the tracker's own. A file that can't be read is reported, and the built-in rules apply. The issue sync files for a branch doesn't use it.
- `parentFollowsSubIssues`: a parent takes its most urgent open sub-issue's priority, and with no cycle, its earliest sub-issue's cycle; a new sub-issue moves a parent outside the plan up too, and so does one sync files under a parent (`tickets.ts follow` says what the parent takes).
- `subIssues`: what create-tickets, and start-work filing from notes, does with an item that matching finds is part of a larger open issue (a project's main issue, say): `auto` files it as a sub-issue of that issue (the default), `ask` asks at the confirmation (a `CHECK` line from `tickets.ts check`, so even `--yes` asks), and `never` files it on its own issue (`check` refuses a plan that puts it under one). Matching marks such a parent with `"matchedParent": true` in the plan; a parent the notes name is kept whatever this says, and so is sync's sub-issue for the same work under another pull request. sync looks without asking, so `ask` reads as `auto` there.
- `assignOnSync`: sync assigns the branch's issue to the person running it on every remote pass, not only when it files the issue. Without it, sync never reassigns an issue.
- `timezone`: the IANA time zone "today" is in for create-tickets' due-date checks and the planning document's dates. Unset, the machine's.
- `workspaceName`: how start-work names the workspace it opens on an issue, and the one `--reuse` renames (default `{id}: {title}`). `{id}` is the issue's id, `{title}` its title, `{priority}` its priority by the team's name for it in `ranks` (`P0`), and `{category}` its label by the kind of work, from the set in the agent instructions or the tracker's `values.labels` (with no set, its only label), and `{due}` its due date (`2026-11-30`). A priority, category, or due date the issue doesn't have drops out with the separator beside it, and so do brackets it leaves empty and a word or symbol glued to its left (`{id} @{due:M/D}: {title}` and `{id} due {due:M/D}: {title}` both read `ENG-12: Fix the login redirect` with no due date): `{priority}/{category}: {title}` reads `P0/Bug: Fix the login redirect`, `P0: Fix the login redirect` with no category, and `Fix the login redirect` with neither. Shorter forms: `{id:short}` is the id's number alone (`12` for `ENG-12` or `#12`), and `{title:N}` and `{category:N}` cut to at most N characters, at a word when one ends in reach (`{title:40}`, `{category:4}` reads `Feat` for `Feature`), and `{due:FORMAT}` writes the due date in a format of `YYYY`, `YY`, `MMM` (`Nov`), `MM`, `M`, `DD`, and `D` with spaces, `/`, `.`, `,`, or `-` between them (`{title} [{due:MM/DD}]` reads `Fix the login redirect [11/30]`, and `Fix the login redirect` with no due date). A bracketed part left with nothing filled in goes whole, its words included: `{id}: {title} (due {due:MMM D})` reads `ENG-12: Fix the login redirect` with no due date. Hyphens, en and em dashes, and `~` count as separators too. `/dev-flows:sync` keeps the name in step when the issue is retitled, re-ranked, or given a new due date (and, with `sync.moveWorkspaceSection`, moves a workspace start-work filed by priority to its new priority's section), but only while the name still has the template's shape with the issue's id in it: a workspace renamed by hand, or named by a template with no `{id}`, is left alone. It needs `{id}` or `{title}` in some form, and no other placeholder. `--no-ticket` work is still named after its title.
- `linkedWork`: what create-tickets, and start-work filing from notes, does with an item whose work an issue in a tracker at `link` already describes (a read-only tracker, such as a customer's workspace): `drop` (the default) drops the item and names that issue as already tracked; `file` still files it in the tracker at `track`, with an `Also tracked in <entry>` line in its description linking the read-only issue, so the team's own tracker holds the work too. Asking for the other one in a run ("file it anyway") wins for that run.
- `queueLinked`: start-ticket-queue lists the issues assigned to you in trackers at `link` too (default true); `false` leaves them out, and start-ticket-queue's `--no-linked` does for one run.
- `queueTeammatePrs`: start-ticket-queue lists an issue assigned to you whose pull requests were all opened and worked on by other people, and offers to work off one (default true); `false` leaves every issue with a pull request out, as before 0.60.0, and start-ticket-queue's `--no-teammate-prs` does for one run.
- `teammatePrBranch`: where work off a teammate's pull request goes, in start-ticket-queue and start-work's `--pr`: `stack` (the default), a branch of your own made from theirs with its own pull request onto it, or `push`, their branch itself, so what you push lands in their pull request. The person can take the other way for one issue in their answer, or with `--pr-branch`.
- `queueOrder`: the order start-ticket-queue goes through issues in, as sort keys applied in turn, each breaking the ties of the ones before it: `blocker` (the issues whose title has `blockerMark` first), `blocks` (the ones blocking other work first), `most-urgent` or `least-urgent`, `earliest-due` or `latest-due`, and `newest` or `oldest` (by when it was filed). Default `["blocker", "most-urgent", "newest"]`; before 0.51.0 the order was always `["most-urgent", "blocker", "earliest-due", "blocks"]`, which this restores. An issue with no due date, or no filing date that can be read, comes last within its group either way round, and issues every key ties on keep the tracker's order. Each key at most once, at most one of each pair (not both `newest` and `oldest`), and no others.
- `repositories`: which repository each tracker project's work lands in, as `<project>=<repository>`, the repository by the name the workspaces integration's `repositories` op gives it (a Superset or Conductor project's name, an Orca repo's, or a checkout's path for git worktrees). start-ticket-queue opens an issue in a listed project in that repository, unless the issue itself names another; a project not listed is decided from the issue. No project may be listed twice.
- `estimateScale`: the estimates the team sizes work in, smallest first (bitfab-dev's 1, 2, 4, 8). sync and create-tickets estimate every issue on it, and create-tickets refuses an estimate off it. Without it, they estimate only when the agent instructions or the tracker's `values.estimate` ask, on the agent instructions' scale.

`tickets.ts check` and `work.ts` read the section themselves; create-tickets reads `subIssues` to draft and `linkedWork` to match; sync reads `dueDateRequired`, `estimateScale`, `blockerMark`, `parentFollowsSubIssues`, `planningDoc`, and `assignOnSync` with `configure get`.

### Every workspace's name or section at once

Sync keeps the name of the workspace it runs in, and with [`sync.moveWorkspaceSection`](#syncs-format) its priority section. Two modes do it for every open one, each changing one thing:

- `/dev-flows:sync workspace-names` renames the ones whose name is out of date, for when `tickets.workspaceName` changes or issues are retitled, re-ranked, or given due dates. Sections stay as they are.
- `/dev-flows:sync workspace-sections` moves the ones that sit in the sidebar section of a priority their issue no longer has (where start-work filed them) to the right one, and files the ones in no section in their issue's priority's, as start-work files a new workspace. That includes ones opened with `--no-section`, which nothing records. Names stay as they are.

Neither commits, pushes, or touches a pull request or branch, and issues are only read. Each shows its list and asks once. Both take `--all-repositories`, `--dry-run` (stop after the list), and `--yes` (don't ask).

- **Which workspaces:** this repository's, or with `--all-repositories` every one the workspaces integration lists, each named by the config in its own repository's checkout (`tickets.workspaceName`, `tickets.ranks`), with this one's standing in as for [work opened in another repository](#work-opened-in-another-repository).
- **Which issue:** the one sync recorded for the branch, else the one the branch names, the one the app links to the workspace (Orca), or the one its name gives, in full or as the number `{id:short}` puts there. Each issue is read once, and only when its workspace could change.
- **Left alone:** a workspace with no issue, one whose name is ambiguous between two trackers, and one whose issue is missing or couldn't be read. `workspace-names` also leaves one named by hand (the same rule sync has), and `workspace-sections` one in a section not named for a priority in `tickets.ranks` ([however it's written](#how-sections-are-matched)), since that's your own grouping, and one in no section whose issue has no priority, even when the team names that rank; a name given by hand doesn't keep a workspace from moving. Archived workspaces aren't listed at all.
- **After a template change:** a name that an earlier `tickets.workspaceName` gave counts as the template's, not as given by hand. The earlier ones come from the committed config's git history, plus the default `{id}: {title}`; one that was only ever in this machine's override isn't known. A plain sync, which doesn't ask, still goes by the current template alone.
- **Done and canceled issues:** their workspaces are renamed or moved like any open one, and the report lists them as ready to clean up.
- **Which apps:** Superset, Orca, and Conductor, through their `renameWorkspace` op. A plain git worktree is known by its path, so there is nothing to rename, and the report says so. Orca has no sidebar sections, so `workspace-sections` covers Superset and Conductor.

#### How sections are matched

Before start-work or sync names a section, it looks at the ones this repository's workspaces are in and uses the one already there for that priority, spelled as it is. Case, spaces, punctuation, and emoji don't count (`p0`, `P-0`, `🔥 P0`), the tracker's own name for the priority works beside the team's (`High` where `tickets.ranks` says `P0`), and so do both together and the word "priority" (`P0 - High`, `High priority`). Any other word makes it another section: `High touch` isn't `High`. When several fit, the one closest to the name in `tickets.ranks` wins. `--section <name>` finds an existing section the same way, by its own name only. A section with no open workspace in it isn't seen, since the apps list sections through their workspaces.

`work.ts names` and `work.ts sections` make the decisions, and the general hooks run around each with its mode's name.

### Work off a teammate's pull request

An issue assigned to you can already have a pull request a teammate opened (they started it, then it was handed to you). start-ticket-queue lists such an issue when every pull request on it is someone else's: for each one the tracker attaches, it reads who opened it and who wrote its commits (the source-control `prAuthors` op) and compares them with you (`currentUser`: your login and the email addresses the host gives for you, plus this checkout's `git config user.email`). A pull request you opened, or one with a commit of yours by login or email, is your own work in flight, and keeps the issue out as before; so does a workspace of yours on its branch, wherever you opened it: any workspace the workspaces integrations list, a git worktree of this repository or of another one with a checkout here (the `repositories` op's paths), or a local branch of that name with commits no remote has (work of yours not pushed yet, even with nothing checked out on it), a pull request it couldn't read (another host's), or a repo with no source-control integration to tell. `tickets.queueTeammatePrs: false` keeps every issue with a pull request out.

The issue's question names each pull request (its number, title, author, whether it's a draft, open, approved, changes requested, closed, or merged, and when it last changed), and offers **Work off #12** first, beside Start fresh, Skip, and Stop (Close is still taken as an answer). A merged, closed, or fork's pull request isn't offered, and the question says why: its work already landed, it was closed without merging, or its branch is in another repository this one can't branch from or push to.

Working off it runs `start-work <ID> --pr <n>`, one of two ways:

- **Stacked** (`tickets.teammatePrBranch: stack`, the default): a branch of your own made from theirs, in a new workspace. Your work gets its own pull request onto their branch, and theirs changes only when they take it. With a stacking integration, start-work tracks the new branch on theirs (its `track` op, in the new workspace's checkout), so sync opens its pull request there; without one, sync opens it against `repo.baseBranch`, and the agent is told to target their branch instead. When your branch would end the same way as theirs (their sync wrote theirs into the issue's `> Branch:` line, or the tracker suggests the same name), it gets `-stacked` on the end, so a branch prefix can never make the two one branch and check out theirs.
- **Pushing to their branch** (`push`, or "push to their branch" in the answer, or `--pr-branch push`): the workspace opens on their branch as it is (Superset and Paradev `workspaces create --pr`, Orca linking the worktree to it, a plain git worktree tracking `origin/<branch>`), and what you push lands in their pull request.

Stacking is the default because pushing to someone else's branch changes work they own: new commits appear in their pull request, and a later sync there also refreshes its description block and its issue. It's never done without the config or the person's answer saying so. Either way the agent's prompt says whose pull request it continues, by number, title, link, and author, and to read its description, review comments and unresolved threads, and CI checks before changing anything; pushing, it also says never to force-push, rebase, or squash their branch, and to leave its title and description to them.

### Work opened in another repository

`start-work --workspaces-repository <name>`, and start-ticket-queue for an issue whose work lands elsewhere, open the workspace in another repository. Settings that describe how work in a repository starts come from the repository the workspace opens in, read from `.agent-flows/config.json` in its checkout on this machine (the `path` the workspaces integration's `repositories` op gives), with this machine's override for that repository applied. Settings that describe the issues, or the session doing the starting, stay this repository's:

| Setting | Whose | Why |
| --- | --- | --- |
| `tickets.workspaceName` | the repository it opens in | sync runs there later and keeps the name in step only while it fits that repository's template |
| `tickets.ranks`, in the workspace's name and its section | the repository it opens in | the names and sections are that repository's, and sync re-files by its ranks (with `sync.moveWorkspaceSection`); `--ranks` still overrides |
| `repo.baseBranch` | the repository it opens in | without one there, its default branch, never this repository's base |
| `integrations.<workspaces integration>` values (`agent`, the worktrees' `directory`) | the repository it opens in | when it doesn't configure that integration, this one's, and the report says so |
| Branch prefix | the repository it opens in | not in the config: the workspace app's project sets it, or the person's own branches there do |
| Setup scripts | the repository it opens in | not in the config: the workspace app runs that project's own |
| Which workspaces integration opens it | this one | it's the app this session runs in (or `--workspaces`), and the repository's name is that app's |
| `tickets.ranks`, in the queue's list and `--priority` | this one | the queue mixes repositories, and lists them one way |
| `tickets.queueOrder`, `blockerMark`, `queueLinked`, `queueTeammatePrs`, `repositories` | this one | they order and route this repository's queue |
| `tickets.teammatePrBranch` | this one | it decides what happens to the teammate's pull request, which this repository's source control reads |
| `integrations.<issue tracker>`: which trackers, their `level`, states, and labels (`{category}`) | this one | the issue is read and moved to in progress in the tracker it's filed in |
| Everything create-tickets files by (`subIssues`, `linkedWork`, `dueDateRequired`, `priorityGuidance`, …) | this one | it files in this repository's tracker |
| `hooks.before`, `hooks.after` | this one | they run around this command, in this checkout |

The agent's prompt is the same everywhere (the issue's title, link, and description): no setting shapes it, and `work.ts plan --prompts` is only the folder the prompts are written to. A workspace with no section flag goes in no sidebar section, since this one's sections aren't that repository's. Issues already open in either repository's git worktrees aren't started again.

When that repository has no config, an invalid one, or no checkout on this machine (Conductor's cloud projects), this repository's config stands in for all of the above but `repo.baseBranch`: work tracked here most likely follows the same team's conventions, which the built-in defaults would drop. The base is then that repository's default branch. `work.ts plan` says which config applies on its first line (`REPOSITORY "web" path="/code/web" config=this base=default reason="it has no .agent-flows/config.json"`), and start-work repeats it before starting and in its report. A valid config that leaves a setting out isn't a missing one: the setting's default applies. `configure.ts integrations workspaces --repository <checkout>` prints the ops filled with that repository's values.

### When audit loop stops

`/dev-flows:audit loop` ends at the first of these, and its report says which:

- **`clean`**: a pass found nothing to fix. When findings were set aside for you along the way, the result is `needs you` instead.
- **A finding came back** after its fix: another try would be a guess.
- **No progress**: no fix from a pass is left in the tree, or two passes in a row found problems only in lines audit's own fixes wrote.
- **A check fails and the right fix isn't clear.** A fix of audit's that caused it is undone first. Checks that already failed before audit started don't count, and are reported.
- **The pass cap**: 6, or `audit.maxPasses`. The last pass only audits, so no fix goes unaudited, and what it still finds is reported as not fixed. Reaching it isn't a clean result:

```json
"audit": { "maxPasses": 3 }
```

A finding that needs your judgment doesn't end the loop: it's set aside, with any finding whose fix depends on it, and the rest are still fixed.

### Evaluate's record

Unset, `/dev-flows:evaluate` is a read-only recommendation. The `evaluate` section makes its verdict something finish can gate on:

```json
"evaluate": {
  "record": true,
  "scope": "delta",
  "reviewer": "subagent",
  "stopOn": "high",
  "instructions": [".agent-flows/review.md"],
  "tests": "bun run test {tests}",
  "fetch": true,
  "scan": [{ "name": "rules", "run": "python3 scripts/review_scan.py --base {base}", "timeout": 300 }]
},
"finish": { "requireEvaluation": "pass" }
```

- **`record`**: after an evaluation of the current branch, and before its report is shown, `evaluate.ts record` keeps its verdict (`pass` for Ship, `flag` for Address first, `stop` for Rethink), its findings, and each changed file's patch-id in `<git common dir>/agent-flows/evaluate/<branch>.json`. It refuses a tree with uncommitted or untracked changes, a HEAD that isn't the remote branch's (the verdict must name the commit that lands), and a record that changed since `scope` read it (`--previous`, so a verdict another session recorded meanwhile isn't overwritten); the review is still given. The `record` argument (`/dev-flows:evaluate record`) records one run without the setting.
- **Findings and their anchors**: the summary's first line is the verdict's (`Address first: <reason>`); each finding after it ends in ` @ ` and the files it lives in, comma-separated, each with an optional line: `[HIGH] Migration: drops a column old code reads. @ db/schema.ts:12, api/routes.ts`. A finding without one is never cleared by a delta.
- **`scope: delta`**: `evaluate.ts scope` compares each file's change (its patch-id against the merge base, without context lines, so the base moving around it doesn't count) with the record's. Only the files that moved are reviewed, and the reviewer re-checks the earlier findings anchored in them. The record drops each earlier finding whose anchors all fall in files reviewed again (or ones the branch no longer changes), keeps the rest, and records the new verdict, made worse only by the earlier verdict when any of its findings still stand: a delta that fixed what was flagged can pass. When none moved (the branch only took in its base), the verdict carries to the new head with no review, and a carry onto the commit the record already names writes nothing. A recorded `stop` is always reviewed again in full, and so is `/dev-flows:evaluate full`, which replaces the record. `scope` prints `since`, the commit a delta or carry starts from.
- **`reviewer: subagent`**: a fresh subagent judges, given the gathered diff, the scope, the issue, the tests' result, the rubric, and the scan's findings, never the conversation that wrote the code. It gets two attempts; after that, evaluate gives no verdict and records nothing.
- **`stopOn: high`**: a confirmed HIGH risk, or a confirmed scan finding whose first word is `STOP`, records `stop`, which finish never lets through (the record escalates it itself). By default (`rethink`) only a Rethink does, and a HIGH risk records `flag`, which finish lets you accept at `pass`.
- **`instructions`**: repo-relative files with the repo's own review rules, pasted verbatim into the judging prompt (the subagent's too) as an extra lens. They add what to look for and how to grade it, and never change the report's format or the verdict rules.
- **`enforceInstructions`**: with `instructions`, the rules they state count as risks even when they're conventions or layer rules, which the shippability lens otherwise leaves to CI. Each broken rule is a Repo rules risk graded as the rubric grades it (its `STOP` or blocker is high, so with `stopOn: high` it records `stop`), never one the change only sits next to.
- **`reportSections`**: a repo-relative file of extra report sections, each a `## <heading>` with what it holds (a Mermaid diagram of the change, a block per finding with how to reproduce it and how to tell it's fixed, a verification plan). They come after the risks and before the verdict, in the file's order; the header, What it does, Risks, Verdict, and the recorded summary keep their format, and a finding they restate keeps its grade.
- **`tests`**: before the judging, `evaluate.ts tests` runs the command with `{tests}` the test files relevant to the change (`{base}` and `{files}` as for `ready.fix`), once, its output in a log in the worktree's git dir. The judge gets whether it passed and the log's path; a failure is a finding, never the verdict by itself. Like a scan, it may write only a test runner's caches and build output.
- **`fetch`**: fetch `origin/<base>` before diffing against it. Unset, evaluate uses the remote-tracking ref as it is.
- **The issue**: with an issue tracker, evaluate finds the branch's issue the way cancel does (the issue sync recorded, a ref in the branch name, the pull request's issue line, then the `> Branch:` line), reading only, and gives the judge its title and description. A gap between the issue and the diff is an observation, never the verdict by itself.
- **`scan`**: hooks at `evaluate.scan` run before the judging; what a passing command prints is findings the review confirms or sets aside, one line each, never the verdict. A scan's own output format needs no wrapper: its hook's `stopFindings` regex marks the lines that are stop findings (which escalate like `[STOP]`), `guidance` the lines that steer the review rather than find anything (which sections apply, how to split the work), and `testFiles` a regex whose first group names test files the change should run, added to what `evaluate.tests` runs.
- **`finish.requireEvaluation`**: before its CI wait, finish runs `evaluate.ts gate`. With no record, or one on another commit (unless `scope: delta` carries it, as above), finish runs `/dev-flows:evaluate record` and gates on what it records; one it still can't record stops. A `stop` verdict stops. A `flag` passes at `flag` and needs your explicit go-ahead at `pass`.

### Hooks

Integrations cover what's the same for every repo on a vendor (Neon branches, Linear issues). **Hooks** cover what's this repo's own: steps at named points in the flows, each one a command or a prompt for the agent. A version-bump check CI enforces, a migration check, regenerated screenshots, a dev server to tear down after a merge, a rule for when the SDKs change.

```json
"hooks": {
  "before": [{ "name": "env", "run": "./scripts/sync-worktree-env.sh" }],
  "after": [
    { "name": "notify", "on": "failure", "run": "./scripts/notify.sh {outcome}" },
    { "name": "new-issue", "flows": ["sync"], "run": "test -z \"$AGENT_FLOWS_ISSUE_FILED\" || ./scripts/announce.sh {issue}" }
  ]
},
"ready": {
  "before": [
    { "name": "version-bump", "run": "./scripts/check-version.sh {base}", "fix": "bun run bump patch" },
    { "name": "migrations", "run": "pnpm db:verify-migrations", "timeout": 300 },
    { "name": "docs-match", "run": "./scripts/check-docs.sh", "recheck": true },
    { "name": "sdk-docs", "paths": ["sdks/**"], "prompt": "Update the SDK docs for what this branch changed" }
  ],
  "beforePublish": [{ "name": "screenshots", "paths": ["ui/**"], "run": "bun run screenshots" }],
  "beforePush": [{ "name": "review-scan", "run": "./scripts/review-scan.sh {base}", "recheck": "report" }]
},
"finish": {
  "after": [{ "name": "server-down", "on": "merged", "run": "./scripts/dev-server.sh down {branch}" }]
}
```

**Points.** Two levels: general points around every command but configure, and a flow's own points at its steps. They nest: `hooks.before`, the flow's steps with its points, the flow's `after`, then `hooks.after`.

| Point | When | Side effects | A failure |
|---|---|---|---|
| `hooks.before` | Start of every command but configure, once its mode is known | Only in the checkout (it runs before ready too) | Stops the command |
| `ready.before` | Once ready has scoped the branch, before its cleanup | Only in the checkout | Stops ready |
| `ready.beforePublish` | After the local checks, before the commit and push; what hooks change is committed | Only in the checkout | Stops ready |
| `ready.beforePush` | After sync's local pass commits the branch, before the push: a check that reads the commits about to publish; ready commits what hooks change | Only in the checkout | Stops ready |
| `ready.beforeFixPush` | In ready's CI step, after each batch of CI fixes is committed, before it's pushed: the same kind of check, for the fix pushes `beforePush` doesn't see; ready commits what hooks change | Only in the checkout | Stops ready (nothing is pushed) |
| `evaluate.scan` | Once evaluate has its scope, before it judges: the repo's own scan of the diff. What a passing command prints goes to the reviewer as findings to verify | None: read only (an exit 2 stops too: a scan has no task to hand over) | Stops evaluate |
| `finish.before` | After finish's gates, before it syncs, waits, or merges; hooks here check, they don't change | Only in the checkout | Stops finish |
| `finish.cleanup` | When finish finds [nothing to land](#when-theres-nothing-to-land), in place of the merge, before its report: teardown for a branch whose work needed no merge. Unset, the `cancel.after` hooks run here instead, whatever cancel modes they name; `[]` runs none. `finish.after` doesn't run then | Allowed: teardown is the point | Reported; the rest still run |
| `finish.beforeCi` | After finish syncs and marks the PR ready, before it waits for CI on the commit that lands, and again after each catch-up to a base that moved (so it should commit only what the head still lacks): for a commit that must land with the merge (a changelog entry) | May commit and push the branch; nothing else shared | Stops finish |
| `cancel.before` | After cancel's survey and gates, before it closes or deletes anything | Only in the checkout | Stops cancel |
| `preview.afterOpen` | Once preview has opened the page, before its report: getting the person onto it (signing in as a test user). A prompt's task is done in the browser that opened `{url}`, only when the session can drive it (its browser tools, or the workspace app's browser pane); otherwise preview passes it on to the person. Configure doesn't try these: they need the page open | Only the local dev server's own data (a test session, seeded rows), never the checkout | Reported; the rest still run |
| `server.started` | Each time a server dev-flows started answers, whichever command started it (server, preview, or `server adopt`), with `{url}` and `{port}`: for what must know the running server's address. A server that comes back on another port runs it again with the new one. Commands only: the server command runs these itself, often for another command | Local files the repo ignores (a local config), nothing shared | Reported in the server's `hooks`; the rest still run |
| `server.stopped` | Each time a server dev-flows started stops while its worktree is still there: `server stop` (and `stop all`, each worktree's own hooks), finish and cancel stopping it, the watchdog stopping an idle one, and a server that exits on its own. Not when its worktree is deleted. Commands only: the watchdog runs these with no agent there | Undoing what `server.started` wrote | Reported in the stop's `hooks` (the watchdog's go to the server's log); the rest still run |
| `ready.after`, `finish.after`, `cancel.after` | End of the command, finished or stopped, before its report | Allowed: teardown is the point | Reported; the rest still run |
| `hooks.after` | End of every command but configure, after the flow's own `after` | Allowed | Reported; the rest still run |

"Only in the checkout" means no deploying, publishing, migrating, or writing to a shared service or database. Ready's hooks run whatever `--skip` says: they're the repo's own requirements, not ready's steps. A command another flow runs (ready's sync) leaves the general hooks to the outer one, and `help` runs none.

**A hook** has a `name` (unique at its point; lowercase letters, digits, `.`, `_`, `-`) and either:

- `run`: a command, from the repo root. Exit 0 passes. **Exit 2** hands its stderr to the agent as a task, for a check that finds something only judgment can fix ("these docs no longer match"). With `"recheck": true`, the flow runs the command once more after the agent does that task, and a command that still exits non-zero fails (a stop, at a point that stops). With `"recheck": "report"`, the agent fixes only the findings it can with confidence and leaves the rest without stopping; the command runs once more, and when it exits 2 again, what it printed is carried to the flow's report as open findings (the JSON's `open`), not a failure. Any other exit still fails. That's for a scan whose findings are partly judgment calls (a review scan before ready pushes: a hard stop exits 1, a finding to weigh exits 2). Any other exit, or running past `timeout` (seconds, default 60), fails; with a `fix` command, the flow runs it once and the check again (a timeout doesn't try the fix). A timeout kills everything the command started.
- `prompt`: a task for the agent at that point, for a rule about a moment ("after the merge, post in #releases") rather than about the code. Rules about the code belong in the agent instructions (a `CLAUDE.md` or `AGENTS.md` next to it), which every flow already reads.

Filters narrow when it applies:

- `paths`: globs, repo-relative (`*` within a directory, `**` across them); only when the branch changed a match.
- `flows`: at a general point, only around these flows (`["sync", "ready", "finish"]`).
- `modes`: the flow's modes, at its own points (`["default", "loop"]`). At a general point, only with `flows`, and they're those flows' modes (`"flows": ["sync"], "modes": ["local"]`).
- `on`: `success` or `failure`, at an `after` point. `merged`, at `finish.after` and `hooks.after`: whenever the pull request merged, even when what came after it (the close-out, the deploy watch) failed and the outcome is `failure`. Teardown and release hooks for a merged branch want `merged`, not `success`.

At `evaluate.scan`, `findings` is a regex (`"^(FINDING|  CHECK|UNTESTED):"`): only the lines of a passing command's output it matches go to the reviewer, and the 400-line budget counts those. Three more sort the rest, each tried before `findings`: `testFiles` (`"^COVERED: (.*)$"`), whose first group is test files (space- or comma-separated) evaluate adds to the tests it runs; `guidance` (`"^(SECTIONS|SUBAGENTS):"`), lines that go to the reviewer apart from the findings, as advice; and `stopFindings` (`"^FINDING: STOP\\|"`), findings that count as stop findings and go to the reviewer whatever `findings` matches. The JSON gives each scan's `output`, and `stops`, `guidance`, and `tests` when it has them.

Commands get these filled in as `{name}`, and the same in their environment, which is safer to read than a pasted string. A flow passes the ones it knows; the rest stay as written in the command, and empty in the environment.

| Placeholder | Environment | Value | Passed by |
|---|---|---|---|
| `{base}` | `AGENT_FLOWS_BASE` | The merge base | Every flow |
| `{branch}` | `AGENT_FLOWS_BRANCH` | The branch | Every flow |
| `{outcome}` | `AGENT_FLOWS_OUTCOME` | `success` or `failure` | `after` points |
| `{pr}` | `AGENT_FLOWS_PR` | The pull request's number | ready (each point, once there's one), sync's `after`, evaluate (`scan` and `after`), finish, cancel |
| `{prs}` | `AGENT_FLOWS_PRS` | Every pull request finish lands, bottom first, space-separated | finish |
| `{issue}` | `AGENT_FLOWS_ISSUE` | The branch's issue id | sync's `after` |
| | `AGENT_FLOWS_ISSUE_FILED` | `1` when this run filed that issue | sync's `after` |
| `{result}` | `AGENT_FLOWS_RESULT` | Which of sync's phases ran: `noop` (neither), `local`, `remote`, or `full` (both) | sync's `after` |
| | `AGENT_FLOWS_MERGED` | `1` when the pull request merged | finish's `after` points |
| `{merge}` | `AGENT_FLOWS_MERGE_COMMIT` | The commit the merge landed | finish's `after` points, once merged |
| `{since}` | `AGENT_FLOWS_SINCE` | The commit the previous recorded evaluation was on | `evaluate.scan`, when there is one |
| `{scope}` | `AGENT_FLOWS_SCOPE` | What evaluate reviews: `full` or `delta` | `evaluate.scan` |
| `{url}` | `AGENT_FLOWS_URL` | The page preview opened; where the dev server serves | `preview.afterOpen`; `server.started`, `server.stopped` |
| `{port}` | `AGENT_FLOWS_PORT` | The dev server's port | `server.started`, `server.stopped` |

Every command also gets `AGENT_FLOWS_FLOW`, `AGENT_FLOWS_MODE`, `AGENT_FLOWS_POINT`, `AGENT_FLOWS_HOOK`, and `AGENT_FLOWS_CHANGED_FILES` (a file listing the branch's changed files, one per line). A command that tests `AGENT_FLOWS_FLOW` against `merge` or `close`, the names finish and cancel had before 0.26, gets a warning: the upgrade renames a hook's `flows` filter, not the text of its command, so prefer `flows` to testing the variable.

**A file that holds the server's URL.** A tool that reads the dev server's address from a local file (a git-ignored `config.local.json`) stays in step with the server through the server's own points, whatever starts or stops it. With `server.ports`, each worktree's server gets its own port from the range, kept for that worktree while it's free and passed to `server.command` as `$PORT` and `{port}`:

```json
"server": {
  "command": "pnpm dev --port {port}",
  "ports": "3001-3099",
  "started": [{ "name": "service-url", "run": "printf '{\"serviceUrl\": \"%s\"}\\n' {url} > .tool/config.local.json" }],
  "stopped": [{ "name": "service-url", "run": "rm -f .tool/config.local.json" }]
}
```

The URL can change between runs (its port was taken, so the server came back on another): `started` runs on every start with the URL it has now, so the file is rewritten. A server that only answered after `server start` stopped waiting gets its `started` hooks on the next run that finds it.

**A server manager of the repo's own.** Some repos run their dev servers through a manager of their own: a daemon or script that starts a worktree's servers in the background, picks their ports, and returns. Set its commands instead of `server.command`, and `/dev-flows:server`, preview, finish, and cancel run them: `up` starts this worktree's server and returns once it's started (required, and never beside `command`), `down` stops it (`server stop`, finish once merged, cancel), `restart` restarts it (default: `down`, then `up`), `status` prints the server's URL and exits 0 while it runs (so a running one is found without `up`; without it, `up` runs every time, which suits a manager whose `up` leaves a running server as it is), and `list` lists the manager's servers across worktrees. Each runs from the repo root with the branch as `$BRANCH` and `{branch}`, the worktree's path as `$WORKTREE` and `{worktree}` (each shell-quoted), and, with `server.ports`, the port as `$PORT` and `{port}`. The URL is `status`'s, else the first one `up` printed, else `server.url` (on the `ports` port); the command waits until it answers, up to `server.timeout`. There's no watchdog for these, and no idle stop: the manager decides when its servers stop. `server.started` and `server.stopped` hooks still run on each start and stop with the URL. For Bitfab's `dsm`, which prints `bitfab → http://localhost:<port>` when it brings a server up:

```json
"server": {
  "up": "dsm up -p bitfab",
  "down": "dsm down -p bitfab",
  "restart": "dsm restart -p bitfab",
  "list": "dsm ls"
}
```

Whatever a hook hands the agent, the command's own rules hold: the same high-confidence bar as a CI fix, and in ready, never a dependency version, and a migration only as [`ready.migrations`](#database-migrations) allows. A task the agent can't do with confidence stops the command and asks.

**Adding them.** `/dev-flows:configure hooks` (or `ready`, `merge`, or a manual run) walks the points one at a time: what each one is for, the hooks it has, and what the checkout suggests for it. Suggestions come from the same read-only look as detection: checks a pull request's CI runs that ready would otherwise meet only after pushing (a version, changelog, or migration check, with `$GITHUB_BASE_REF` turned into `{base}`), package scripts and `scripts/` files named for those checks (a file runs through the package script that runs it, else its shebang, else the lockfile's runner), a package's `bump` script as a version check's fix, and teardown scripts for `finish.after` and `cancel.after`. A check the detected `ready.checks` already run isn't offered, so it doesn't run twice. Rules in the agent instructions about a moment are offered as prompts. Nothing is added unless you take it, and auto mode only lists what it found. Before writing a command hook at a `before` point, configure tries it once with `hooks.ts try <point> --hook '<json>'` (its filters ignored, its fix never run, since that would change the checkout), so a check that fails on a clean branch shows up now rather than on the next ready. `after` points aren't tried: teardown has side effects.

You can also edit the file and check it with `configure.ts show`. A hook that breaks the file stops every flow until it's fixed, but `configure.ts write` patches an invalid file as it stands, so a write that fixes the hook goes through.

**How flows run them.** `src/commands/hooks.ts run <point>... --flow <flow> [--mode] [--base] [--branch] [--outcome] [--pr] [--prs] [--issue] [--issue-filed] [--result] [--merged] [--merge-commit] [--since] [--scope] [--url] [--port] [--max-wait <seconds>]` runs the lists in order and prints `status`: `done` (with `ran`, each hook's result, and `failures` at reporting points), `agent` (a task, and where to resume: the flow does it, then calls again with `--after <point>/<name>`, so the work lands between the hooks around it; a `recheck` hook's command runs again first), `stop`, or `running`. `open` carries what a `recheck: "report"` hook's command still printed after the task, for the report. Each hook's full output goes to a log in the worktree's git dir; the JSON carries only the end of a failure's. At `evaluate.scan`, `findings` also carries what each passing command printed (its first 400 lines, after its `findings` filter).

Commands run detached, each in its own process group with a watchdog for its timeout, so a slow one (a 30-minute test suite) doesn't need the agent's shell to stay open that long. With `--max-wait <seconds>`, a call stops waiting after that long and prints `running` (the hook's `name`, `seconds` so far, `pid`, and its `resume`), with the hook still running; the call `--wait <point>/<name>` picks it up where it is and goes on with the rest. The skills pass a `--max-wait` a bit under the host's limit on one command (Claude Code's is 10 minutes) and call again until the status is something else. The timeout holds across calls, whether or not anyone is waiting.

### Sections

The file is made of **sections**: objects of fields at a dotted path (`repo`, `integrations.github`). Every section follows the same rules:

- **Configure is idempotent.** Configured values win over detected ones, `skipped` remembers sections the team declined, and writes are normalized (registry order) and skipped when nothing changed. A second run with nothing new reports "up to date" and touches nothing.
- **Reads go through one door.** Flows read with `configure.ts get <path>...` (`get repo.baseBranch`) or `configure.ts integrations <capability>...`. When the file is missing, invalid, or doesn't set what's asked, it exits 2 with `{"configured": false}` and the skill sends you to `/dev-flows:configure` instead of guessing; `get <path>... --optional` reads an unset optional setting as `null` instead. An unknown path or capability is a hard error, and tests check every `get` and `integrations` call in the generated skills against the registries. The exceptions are `sync` and `ready`, whose fields all have defaults: `sync.ts` reads `sync` itself, over the format recorded for the branch, and the survey prints the result as `format`; `ready.ts plan` reads `ready` and prints it as `commands`.
- **Forward compatible.** `version` is the format: older files are migrated forward on read (`MIGRATIONS` in `src/config/config.ts`), and a file from a newer plugin is rejected with "upgrade the plugin" rather than misread. Sections and fields this plugin doesn't know are warnings, never errors, and writes keep them, so teammates on different plugin versions don't break each other. The exception is a format change itself: once anyone writes the new `version`, teammates on an older plugin get "upgrade the plugin" until they update. Version 2 (`services` renamed to `integrations`, with instance lists) is one, so update the whole team to 0.2 together. Version 6 moves `preview`'s `command`, `url`, and `timeout` to their own `server` section, which the server command reads.
- **Strict where it's known.** Known fields are type-checked (`string`, `boolean`, `string[]`, `number[]`), required fields are enforced, and a write can only touch sections in the registry, or a [custom integration](#custom-integrations)'s entry.

### Adding an integration

Write an `IntegrationSpec` in `src/integrations/<id>/spec.ts` (with any built-in adapters in `src/integrations/<id>/adapter.ts`) and list it in `INTEGRATIONS` in [`src/integrations/index.ts`](src/integrations/index.ts):

```ts
export const bitbucket: IntegrationSpec = {
  path: "integrations.bitbucket",
  name: "Bitbucket",
  purpose: "Pull requests, pipelines, code review",
  fields: [
    { key: "workspace", description: "Workspace slug", example: "acme", required: true },
    { key: "repo", description: "Repository slug", example: "web", required: true },
  ],
  lookup: "`bb repo view`, or ask",
  access: {
    cli: { bin: "bb", auth: ["bb", "auth", "status"] },
    api: { base: "https://api.bitbucket.org/2.0", token: ["BITBUCKET_TOKEN"] },
  },
  provides: {
    sourceControl: {
      prRef: "A bare number, or `https://bitbucket.org/{workspace}/{repo}/pull-requests/<N>`",
      prDiff: {
        cli: "`bb pr diff <N> --repo {workspace}/{repo}`",
        api: '`curl -fsSL -H "Authorization: Bearer {token}" "https://api.bitbucket.org/2.0/repositories/{workspace}/{repo}/pullrequests/<N>/diff"`',
      },
      // ...every op sourceControl declares
    },
  },
  detect: (ctx) => { /* from the origin remote */ },
}
```

That's all. Validation, detection, the plan, `get`, `integrations`, and the configure skill's tables come from the registries; `bun run build` regenerates the skills. The registry tests check every section against the shared contract (well-formed path, unique fields, examples that match their types), and every integration against the capabilities it claims: each op implemented, every variant's way of reaching it declared in `access`, `{token}` only in API variants, and `{field}` only for required fields.

A new **capability** goes in `CAPABILITIES`, with at least one provider. Give it ops only when a skill needs them: adding an op means every provider has to implement it. `required: true` makes a section always configured (like `repo`), for settings every flow can rely on. Changing the *shape* of existing data, rather than adding to it, means bumping `CONFIG_VERSION` and adding a migration.

## How it's built

The workflows ship once, in `dev-flows-base`, and the commands people type ship in front-end plugins that read them. `dev-flows` is one front end; a team can ship its own under its own name (with its own commands beside them) and still get every workflow change the day it's released, with nothing to rebuild.

- **The base has no skills.** Each flow renders as a plain file per host, `flows/<host>/<flow>/flow.md` (`claude`, `cursor`, `codex`, `amp`), with its phases as `references/<phase>.md` beside it, loaded only when the flow gets there. The hosts' copies differ only in host conventions: commands are written `/<caller>:<name>` (Cursor `/<caller>-<name>`, Codex `$<caller>:<name>`, Amp `<caller>:<name>`), and questions name the host's own tool, and the scripts they run are under `$DEV_FLOWS_BASE/src/commands/`. Nothing from the base shows up as a command.
- **A front end is one short skill per flow.** `/dev-flows:sync` finds the base, reads `flows/claude/sync/flow.md` (a Cursor front end `flows/cursor/sync/flow.md`, and so on), and follows it as the caller `dev-flows`, so every command the flow names is `/dev-flows:…`. When one flow runs another (ready running sync), it reads that flow's file with the same caller.
- **The base tells each session where it is.** Its `SessionStart` hook puts the install path and the flow contract in the session's context and exports `DEV_FLOWS_BASE` for shell commands. When the hook didn't run (hooks turned off with `disableAllHooks`), the front end's skill finds the install path in Claude Code's record of installed plugins (`installed_plugins.json`), reads the contract from `flows/manifest.json`, and writes the path in place of `$DEV_FLOWS_BASE` in the flow's commands. Cursor, Codex, and Amp have no such hook, so their wrappers always do that, finding the base with `locateBaseCommand` (`src/flows/front-end.ts`): the newest install, for that host or any other, else a clone at `~/.config/agent-flows/dev-flows-base`.
- **The flow contract** (`FLOW_CONTRACT` in `src/flows/kit.ts`, written to `flows/manifest.json`) is what front ends rely on: each flow's path, how the caller is passed, and which flows exist. It changes only when older front ends couldn't follow the base any more; a front end built for another contract tells the user to update it instead of running.
- **Updates.** A Claude Code front end depends on `dev-flows-base` with no version, so it always gets the latest. With auto-update on, a new base reaches every front end in the next session. On the other hosts, updating the base is the user's (or their marketplace's) to do, and the wrapper picks up the newest one installed.

`renderFrontEnd({ host, plugin, marketplace, flows, exclude })` (`src/flows/front-end.ts`) writes a front end's skills in a host's format; `exclude` leaves out flows the front end has its own version of, and every wrapper then sends a base flow that runs one of them (finish running evaluate) to the front end's own command instead of the base's file. `aliases` keeps a flag the front end took under its own name (`{ flow: "ready", from: "--claude-review", to: "--review" }`): that flow's wrapper passes it on as the base's. The build also writes each wrapper into the base as a template for every host (`flows/<host>/front-end/<flow>/SKILL.md`, with slots for the plugin and marketplace), so a front end in another repo can write its skills from the installed base with Node alone: `node "$DEV_FLOWS_BASE/src/commands/front-end.ts" write [--host <host>] --plugin <name> --marketplace <marketplace> --dir <plugin dir> [--exclude <flows>] [--alias <flow>:--<flag>=--<flow's flag>,...]`. It never overwrites a skill it didn't write, removes only wrappers it wrote, and warns about an excluded flow the front end has no command for, since the base's flows call every flow by name; `check` with the same flags writes nothing and exits 1 when the wrappers are stale.

**Building a front end in another repo:** point an agent at [`FRONT-END.md`](FRONT-END.md) (in an installed base, `$DEV_FLOWS_BASE/FRONT-END.md`), for example "Follow $DEV_FLOWS_BASE/FRONT-END.md to make bitfab-dev a dev-flows front end." It walks through choosing which flows the base runs, the `dependencies` entry, the marketplace's `allowCrossMarketplaceDependenciesOn` (Claude Code won't install a dependency from another marketplace without it), writing the wrappers, and getting the team the `agent-flows` marketplace. For a front end on Cursor, Codex, or Amp, `front-end.ts write --host cursor` (or `codex`, `amp`) writes that host's wrappers: Cursor's skills are `skills/<plugin>-<flow>`, and each wrapper finds the base on its own.

## Releasing

The version lives in `.claude-plugin/plugin.json`, because that's what Claude Code compares: an installed plugin updates only when the version changes, so a change merged without a bump never reaches anyone. `dev-flows-base` and every `dev-flows` front end share one version, in each host's manifest (`.claude-plugin`, `.cursor-plugin`, `.codex-plugin`, and the Amp front end's `package.json`): `bun run bump` sets them all, and CI fails when any differs.

- **Bump it in every PR that changes the plugin:** `bun run bump patch` (or `minor`, `major`) in `packages/dev`. Patch for fixes and wording, minor for new commands, sections, or fields, major when a change breaks existing configs or habits. It bumps from the latest of `main` and the released versions, not from the file, so re-running it (say, after another PR took the next version and you rebased) lands on the right number.
- **CI rejects a PR whose version won't ship.** The `plugin-version` check fails when `packages/dev` or a `plugins/dev-flows*` front end changed (test files aside) and the version isn't past `main`'s current one, or is already released, e.g. two PRs that both bumped to the same version. Run it locally with `bun run check-version origin/main`.
- **Merging releases it.** Users pull from `main` through the marketplace. On each push to `main` with a new version, the release workflow tags the commit `agent-flows--vX.Y.Z` and creates a GitHub release with generated notes. If the version was already released but the plugin changed since (a PR merged without re-running the check against the latest `main`), the release job fails, so it can't go unnoticed; bump and merge to fix it.
- **Check a flow change end to end before merging it** when it changes how flows read each other, the wrappers, or wording a model has to follow: `bun run e2e` in `packages/dev`. It serves this checkout as a marketplace, installs `dev-flows` from it at local scope, and runs real headless sessions of sync, ready, finish, evaluate, cancel, and audit (on Opus, Sonnet, and Haiku, and with hooks off) in throwaway repos (Claude Code only: the other hosts' front ends are checked by the unit tests, not live), with a fake `gh` (`scripts/e2e/fake-gh.ts`) as GitHub: CI is `node --test` at the commit, and merges are real. Each run passes when the session loaded its flow, never wrote `<caller>`, and left the pull request where the flow should (opened, ready and green, merged, or closed). Audit's runs start on a branch with a bug planted beside the person's own uncommitted edits, and pass when the bug is fixed (or, with `audit.maxPasses` 1, only reported, with the cap named), the person's edits are as they were, and nothing was committed, staged, pushed, or opened. It needs a signed-in `claude`, costs about $10 for every run (`--only sync-haiku,cancel-sonnet` for a few; `--list` lists them), and removes everything it installed when it ends. It's manual, not CI: a model's run varies.
- **The config format has its own version** (`CONFIG_VERSION`), separate from the plugin's. Bump it only when the shape of `.agent-flows/config.json` changes, with a migration.

## Layout

| Path | Contents |
|---|---|
| `src/flows/` | Flow definitions (build time only) |
| `src/commands/` | Scripts the skills run (`configure.ts`, `sync.ts` for sync's git state and no-op gate, `ready.ts` for ready's scope and its CI passes (settled, timed out, stalled), `audit.ts` for telling audit's edits from the ones already in the tree, `hooks.ts` for running the repo's hooks at a point and trying one before it's configured, `server.ts` for a worktree's dev server: finding, starting, watching, adopting, and stopping it, and stopping the ones left by deleted worktrees, `prototype.ts` for serving a worktree's mockup pages, `tickets.ts` for create-tickets' plan checks, table, and planning document, and `work.ts` for what start-work starts, the order start-ticket-queue goes in, and the lock starts take to open workspaces one at a time, and `prototype.ts` for prototype's pages folder, its local server, and its `prototype.index` record, and `front-end.ts` for writing a front end's wrapper skills from the installed base). Node built-ins only, since nothing is installed at runtime |
| `src/config/` | The config format: capability registry (`capabilities.ts`), integration and section registry (`sections/`), capability resolution (`integrations.ts`), validation, patching, planning, detection. Runtime code, same rules |
| `flows/` | Generated: each flow once per host (`claude`, `cursor`, `codex`, `amp`) as `flows/<host>/<flow>/flow.md` plus its phases in `references/`, `manifest.json` (the flow contract and each host's flows), and each host's front-end wrapper templates in `flows/<host>/front-end/`. Don't edit them; run `bun run build` |
| `hooks/` | The `SessionStart` hook (`src/commands/session-start.ts`) that tells each session where the base is installed |
| `scripts/` | `build-skills.ts` renders `flows/` and each front end's `skills/`; `version.ts` bumps every plugin manifest's version together and backs the CI version checks |
| `FRONT-END.md` | The prompt an agent follows to make another plugin a dev-flows front end |
| `.claude-plugin/plugin.json` | The `dev-flows-base` manifest and version. The repo-root `.claude-plugin/marketplace.json` points here |
| `.cursor-plugin/plugin.json`, `.codex-plugin/plugin.json` | The base's Cursor and Codex manifests, at the same version. The repo-root `.cursor-plugin/marketplace.json` and `.agents/plugins/marketplace.json` point here |
| `../../plugins/dev-flows/` | The `dev-flows` front end: its manifest (which depends on `dev-flows-base`) and generated `skills/`, one per flow |
| `../../plugins/dev-flows-cursor/`, `../../plugins/dev-flows-codex/`, `../../plugins/dev-flows-amp/` | The `dev-flows` front end for Cursor, Codex, and Amp: a manifest and generated `skills/` each (for Amp, `package.json` and a generated `index.js` that registers the skills) |

`bun run validate` typechecks, tests, and fails when a generated file is stale or a file in a generated directory isn't generated any more.
