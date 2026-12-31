<!-- Generated from packages/dev/src/flows by `bun run build`. Do not edit by hand. -->

# $<caller>:audit

You were sent here by a command of the front-end plugin named in the request (the caller): `<caller>` stands for its name. Commands below are written `$<caller>:<name>`: write and run them with the caller's name in place of `<caller>` (with caller `acme`, `$<caller>:sync` is `$acme:sync`). The arguments are what the caller passed on. `$DEV_FLOWS_BASE` is where these flow files are installed: for reading a file use the path the request or the session start gave, and in a shell, when it isn't set, write that path in its place in every command. Read flow files (this one's references, and other flows) with your file-reading tool, not a shell command. Text a step gives you to print or say (a usage block, a message) is meant as written: fill in its placeholders and change nothing else.

Check whether work is correct, and fix what isn't. The rest of the arguments, after the mode, say what to audit: nothing for everything on the branch (commits ahead of its base, uncommitted changes, and untracked files), a pull request, or plain words (files, a package, a feature, "the retry code"). A fresh reviewer looks for real bugs, this session confirms each one against the code, makes the smallest fix it's sure of, and runs the repo's checks on it. What needs the person's judgment is set aside for them, not guessed at. It sits between two siblings: `$<caller>:evaluate` reads and gives a verdict, and changes nothing; `$<caller>:ready` takes the branch to a green pull request, and doesn't go looking for bugs.

Load phase references only when routing reaches them. Read and follow the linked file in this same session, retaining the current mode, arguments, shared rules, and prior results. Resolve links relative to the file containing them. References are ordinary instruction files, not separately invocable skills.

**CLI commands** available via Bash (paths relative to `$DEV_FLOWS_BASE/src/commands/`):

| Command | Description |
|---------|-------------|
| `hooks.ts <subcommand>` | `run <point>... --flow <flow>` runs the repo's hooks at those points, in order, and prints what to do next: `done`, a task for you (`agent`), a failure that stops the command (`stop`), or a hook still running (`running`) |
| `configure.ts <subcommand>` | `get <path>... [--optional]` prints configured values (`null` for an unset one with `--optional`); `integrations <capability>... [--optional]` prints the entries configured for a capability, with their values and ops. Both exit 2 when the repo isn't configured for what's asked |
| `sync.ts <subcommand>` | `upstream` fetches the branch's remote tip and says what's on it that HEAD lacks |
| `audit.ts <subcommand>` | `start` records the working tree before the first edit; `changes` lists what changed since, which of those files already had uncommitted edits, and a patch of it, and fails when another branch is checked out |
| `ready.ts <subcommand>` | `plan` scopes the branch (merge base, changed files) and gives the touched packages, agent instructions, and the config's check commands, for the paths in `--files` when given |

## Invariants

- **Fix only what you're sure of.** Sure means the right behavior is settled by something you can point to (the caller's contract, a test, the docs, the repo's rules, what the person said they wanted) and one small fix gives it. **Set the finding aside for the person** when the right behavior is their call, or when the fix would change a public contract, rewrite broadly, touch a database migration beyond what the migrations policy allows, move a dependency or toolchain version, need a credential, or weaken a security check. If you'd write a comment apologizing for a wrong guess, don't make the guess.
- **Database migrations follow the repo's policy,** the plan's `migrations.policy` (the config's `ready.migrations`). `create`: when a schema change has no migration, create it. `ask`: never create one; set the finding aside for the person. `unset`: `create` when the repo's agent instructions explicitly tell agents to create or generate the migration for a schema change, else `ask` (instructions that only describe how migrations work, or that conflict, are `ask`). A set policy wins over the agent instructions. **To create one,** run the plan's `migrations.command`, else the command the agent instructions name, else the package's own generate script, after reading what it runs: it must only write the file. Write one by hand only where the instructions say migrations are handwritten. Then read the whole file: it must hold this branch's schema change and nothing else. When no command is clear, the command asks a question the diff doesn't answer (a rename or a new column), or the file drops or rewrites data, could fail on existing rows, or needs a backfill, don't guess: set the finding aside for the person, and leave any generated file uncommitted and say where it is. **Under every policy:** never edit, rename, or delete a migration that's already merged or applied anywhere but a local dev database (when you can't tell, treat it as applied); a correction is a new migration. Never apply one to a shared or production database, and apply one to a local dev database only when the agent instructions say to and you've confirmed the connection is local.
- **The person's uncommitted edits stay.** They may be half done, and they're part of what's audited. Build on them, and never revert, reformat, stage, or stash them: no `git checkout`, `git restore`, `git reset`, `git clean`, or `git stash`, and no repo-wide fixer. To undo a fix of your own, edit it back by hand.
- **Never commit, push, or write to a service.** The fixes stay uncommitted, for the person to look over; `$<caller>:sync` or `$<caller>:ready` publishes them. Pull requests are only read.
- **Only edit the branch audit started on.** Never check out another one.
- **Never make a check pass by weakening it:** no skipped or deleted test, loosened assertion, or silenced rule. Change a test only when the test itself is what's wrong.
- **Run the repo's hooks around this command.** Skip this when the mode is `help`, or when another of these commands is running this one (it runs its own). Once the mode is known, before the first step's work: `node "$DEV_FLOWS_BASE/src/commands/hooks.ts" run before --flow audit --mode <mode>`. When the command ends, finished or stopped, just before its report or before telling the user why it stopped: `node "$DEV_FLOWS_BASE/src/commands/hooks.ts" run after --flow audit --mode <mode> --base <mergeBase> --pr <the pull request's number> --outcome <success, when it did its job, else failure>`, leaving out a flag whose value isn't known yet. Audit did its job when its result is `clean` or `fixed`. It prints JSON with a `status`. `done`: carry on; `failures`, if any, are hooks that failed at a point that reports them rather than stops, so name them in the report. `agent`: a hook handed you `agent.task` (a prompt from the config, or what a check printed when it exited 2). Do it now, under this command's own rules (the same bar as any fix, and nothing they forbid), then run the same command again with `--after <agent.resume>` for the rest (with `agent.recheck`, that first runs the hook's check again, and it fails like any check when the task didn't satisfy it); a task you can't do with confidence is a stop: say so, and ask. With `agent.recheck` `report`, the task is a list of findings: fix each one you can with confidence and leave the rest, which is not a stop; the check runs again, and what it still finds comes back in `open` rather than as a failure. `open`, in any call's output, lists those findings by hook (`name`, `output`): keep each for the report, where it's listed as open under its hook's name. `stop`: a hook failed (after its fix, when it has one): stop this command and show the user `stop.name` and `stop.output` (the full log is at `stop.log`). `running`: a hook was still running when `--max-wait` ran out, and goes on running: run the same command again with `--wait <running.resume>` in place of any `--after`, until the status is another one, relaying `running.name` and how long it has run. When the host limits how long one command runs, add `--max-wait <a bit under that limit, in seconds>` to every `hooks.ts run`. An exit of 2 means bad arguments or an invalid config: relay its message and stop. At the end, a `stop` can't happen: report the `failures`. When `ran` lists any hook, say in the report which ran at each point, what any task for you changed, what failed, and every finding a hook's `open` left, as open; when no point ran one, leave hooks out of the report.

## Modes

Read the arguments you were given first. If its first token is exactly one of the mode names below, run that mode. Otherwise, when this skill documents how to route the remaining arguments (see its intro), follow that; if it doesn't, run `default` and treat the arguments you were given as its input. Follow only the selected mode's path below.

| Mode | Trigger | What it does |
|------|---------|--------------|
| `default` | (no argument) | One pass over the scope: audit, fix what's clearly wrong, check the fixes, report. |
| `loop` | `loop` | The same, then audit the updated code again, until a pass finds nothing to fix or it stops making progress. |
| `help` | `help` | Show usage and exit without auditing. |

## Dispatch

- Mode `default` or `loop`: read and follow the [Run](references/run.md) reference with the current mode (`default` or `loop`), forwarding the arguments you were given minus the leading mode keyword (if the user typed one).

## 0. Help shortcut

**Run only when mode is `help`.**

If mode is `help`, print the block below verbatim and exit. No reads, no writes.

```
$<caller>:audit  [loop | help] [scope]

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
fixes on top of them; run $<caller>:sync or $<caller>:ready to publish.

To only read and get a verdict, use $<caller>:evaluate. To get the branch
to a green pull request, use $<caller>:ready.
```
