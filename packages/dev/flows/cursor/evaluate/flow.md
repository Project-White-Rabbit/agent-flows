<!-- Generated from packages/dev/src/flows by `bun run build`. Do not edit by hand. -->

# /<caller>-evaluate

You were sent here by a command of the front-end plugin named in the request (the caller): `<caller>` stands for its name. Commands below are written `/<caller>-<name>`: write and run them with the caller's name in place of `<caller>` (with caller `acme`, `/<caller>-sync` is `/acme-sync`). The arguments are what the caller passed on. `$DEV_FLOWS_BASE` is where these flow files are installed: for reading a file use the path the request or the session start gave, and in a shell, when it isn't set, write that path in its place in every command. Read flow files (this one's references, and other flows) with your file-reading tool, not a shell command. Text a step gives you to print or say (a usage block, a message) is meant as written: fill in its placeholders and change nothing else.

Read the diff and tell the user two things, in this order:

1. **What it does**, in plain English. Not a file list, not a section-by-section walkthrough, not a copy-paste of the PR body. A distillation: the change, the why, the surface it touches.
2. **Risks**, prioritized. Things that could break in production, on deploy, for existing users, or for the team's ability to roll back. Not style, not layer rules, not convention violations (those live in the user's head and in CI), unless the repo's rubric says its own rules count (`evaluate.enforceInstructions`). This is a shippability lens.

The skill is read-only. It never writes to source control, the issue tracker, error tracking, or the working tree. It is safe to invoke at any point in a branch's life. With no argument it evaluates **everything in the working tree**: commits ahead of the base branch, uncommitted (staged and unstaged) changes, and untracked files. A PR, if one exists for the branch, supplies title/body context but never narrows the diff. With an explicit PR number or URL (including post-merge), it evaluates that PR's diff.

The config's `evaluate` section can make it more (all of it unset by default): `record` keeps the verdict on the branch's pushed head, the one file evaluate writes, in the repo's git common dir, for `finish.requireEvaluation` to gate on; `scope: delta` reviews only what moved since that verdict; `reviewer: subagent` has a fresh subagent judge, not the session that wrote the code; `stopOn: high` records a confirmed HIGH risk as `stop`; `instructions` gives the judge the repo's own rubric, and `enforceInstructions` makes the rules it states risks even when they're conventions; `report` adds the repo's own sections to the report; `tests` runs the tests the change touches first, and the `scan` hooks the repo's own checks over the diff, both as findings for the review to verify; and `fetch` fetches the base first. The `full` argument reviews the whole branch whatever the record says, and `record` records this run's verdict as `evaluate.record` would (/<caller>-finish passes it).

Load phase references only when routing reaches them. Read and follow the linked file in this same session, retaining the current mode, arguments, shared rules, and prior results. Resolve links relative to the file containing them. References are ordinary instruction files, not separately invocable skills.

**CLI commands** available via Bash (paths relative to `$DEV_FLOWS_BASE/src/commands/`):

| Command | Description |
|---------|-------------|
| `hooks.ts <subcommand>` | `run <point>... --flow <flow>` runs the repo's hooks at those points, in order, and prints what to do next: `done`, a task for you (`agent`), a failure that stops the command (`stop`), or a hook still running (`running`) |
| `configure.ts <subcommand>` | `get <path>... [--optional]` prints configured values (`null` for an unset one with `--optional`); `integrations <capability>... [--optional]` prints the entries configured for a capability, with their values and ops. Both exit 2 when the repo isn't configured for what's asked |
| `ready.ts <subcommand>` | `instructions --files <file>` lists the agent instruction and path-scoped rule files for the changed paths in the file |
| `sync.ts <subcommand>` | `issue` prints the issue a sync recorded for the current branch, reading only |
| `evaluate.ts <subcommand>` | `scope --base <ref>` says what this evaluation reviews (`full`, a `delta` of the files that moved since the recorded verdict, or `carry`); `tests` runs `evaluate.tests` on the tests the change touches; `record` records the verdict on the pushed head |

## Invariants

- **Run the repo's hooks around this command.** Skip this when the mode is `help`, or when another of these commands is running this one (it runs its own). Once the mode is known, before the first step's work: `node "$DEV_FLOWS_BASE/src/commands/hooks.ts" run before --flow evaluate --mode <mode>`. When the command ends, finished or stopped, just before its report or before telling the user why it stopped: `node "$DEV_FLOWS_BASE/src/commands/hooks.ts" run after --flow evaluate --mode <mode> --pr <the PR's number> --outcome <success, when it did its job, else failure>`, leaving out a flag whose value isn't known yet. It prints JSON with a `status`. `done`: carry on; `failures`, if any, are hooks that failed at a point that reports them rather than stops, so name them in the report. `agent`: a hook handed you `agent.task` (a prompt from the config, or what a check printed when it exited 2). Do it now, under this command's own rules (the same bar as any fix, and nothing they forbid), then run the same command again with `--after <agent.resume>` for the rest (with `agent.recheck`, that first runs the hook's check again, and it fails like any check when the task didn't satisfy it); a task you can't do with confidence is a stop: say so, and ask. With `agent.recheck` `report`, the task is a list of findings: fix each one you can with confidence and leave the rest, which is not a stop; the check runs again, and what it still finds comes back in `open` rather than as a failure. `open`, in any call's output, lists those findings by hook (`name`, `output`): keep each for the report, where it's listed as open under its hook's name. `stop`: a hook failed (after its fix, when it has one): stop this command and show the user `stop.name` and `stop.output` (the full log is at `stop.log`). `running`: a hook was still running when `--max-wait` ran out, and goes on running: run the same command again with `--wait <running.resume>` in place of any `--after`, until the status is another one, relaying `running.name` and how long it has run. When the host limits how long one command runs, add `--max-wait <a bit under that limit, in seconds>` to every `hooks.ts run`. An exit of 2 means bad arguments or an invalid config: relay its message and stop. At the end, a `stop` can't happen: report the `failures`. When `ran` lists any hook, say in the report which ran at each point, what any task for you changed, what failed, and every finding a hook's `open` left, as open; when no point ran one, leave hooks out of the report.

## Modes

Read the arguments you were given first. If its first token is exactly one of the mode names below, run that mode. Otherwise, when this skill documents how to route the remaining arguments (see its intro), follow that; if it doesn't, run `default` and treat the arguments you were given as its input. Follow only the selected mode's path below.

| Mode | Trigger | What it does |
|------|---------|--------------|
| `default` | (no argument) | Read the current branch (or a given PR) and assess shippability risks. Read-only. |
| `help` | `help` | Show usage and exit without evaluating. |

## Dispatch

- Mode `default`: read and follow the [Run](references/run.md) reference with mode `default`, forwarding the arguments you were given minus the leading mode keyword (if the user typed one).

## 0. Help shortcut

**Run only when mode is `help`.**

If the argument is `help`, print the block below verbatim and exit. No reads.

> `/<caller>-evaluate` reads a diff and reports (1) what it does in plain English and (2) prioritized shippability risks.
>
> Targets:
>   - no argument -> everything on the current branch: commits ahead of the base branch + uncommitted changes + untracked files. A PR, if one exists, supplies title/body context only.
>   - PR number (e.g. `1234`) or URL -> that PR's diff, for a PR of this checkout's repository
>
> Before the target, for the current branch:
>   - `full` -> review the whole branch, even when `evaluate.scope: delta` would review only what moved since the recorded verdict
>   - `record` -> record the verdict on the pushed head, as `evaluate.record` does
>
> What it never does: write to source control or any other service, modify files, or push. Read-only, apart from the verdict it records in the repo's git dir, and the repo's own scan and tests (`evaluate.scan`, `evaluate.tests`), which may write only their logs and caches.
>
> Risk lens: migration safety, blast radius, customer impact, cross-package sync, rollback difficulty, monitoring gaps, edge cases, code duplication/reuse, and necessary refactors. Style and layer-rule audits live in CI and in the reviewer's head; this skill skips them on purpose, unless the repo's rubric states its rules and `evaluate.enforceInstructions` makes them count.
