import {
  amp,
  baseTarget,
  claudeCode,
  codex,
  createFlowKit,
  cursor,
  defineCommandCatalog,
  type TargetSpec,
} from "@agent-flows/core"

/** The plugin that ships every flow and the commands they run, with no skills. */
export const BASE_PLUGIN = "dev-flows-base"

/** Shell variable holding the base's install directory. */
export const BASE_ROOT_VAR = "DEV_FLOWS_BASE"

/**
 * The version of what front ends rely on: each flow's file path, how the
 * caller is passed, and the flows that exist. Bump it when one of those
 * changes in a way older front ends can't follow.
 */
export const FLOW_CONTRACT = 1

/** Where a host's flows live in the base, relative to its root. */
export function flowsDir(host: string): string {
  return `flows/${host}`
}

/** The agent hosts the base renders its flows for. */
export const HOSTS = ["claude", "cursor", "codex", "amp"] as const

export type Host = (typeof HOSTS)[number]

/**
 * How each host writes a front end's command, `<caller>` standing for the
 * front end's plugin name.
 */
export const CALLER_CMDS: Record<Host, string> = {
  claude: "/<caller>:",
  cursor: "/<caller>-",
  codex: "$<caller>:",
  amp: "<caller>:",
}

/** What each host calls itself, for prose. */
export const HOST_NAMES: Record<Host, string> = {
  claude: "Claude Code",
  cursor: "Cursor",
  codex: "Codex",
  amp: "Amp",
}

/** A host's skill conventions for `plugin`'s skills. */
export function hostTarget(host: Host, plugin: string): TargetSpec {
  switch (host) {
    case "claude":
      return claudeCode({ plugin })
    case "cursor":
      return cursor({ plugin })
    case "codex":
      return codex({ plugin })
    case "amp":
      return amp({ plugin })
  }
}

export function isHost(value: string): value is Host {
  return (HOSTS as readonly string[]).includes(value)
}

function hostBase(host: Host): TargetSpec {
  return baseTarget(hostTarget(host, BASE_PLUGIN), {
    rootVar: BASE_ROOT_VAR,
    flowsDir: flowsDir(host),
    callerCmd: CALLER_CMDS[host],
    generatedNotice:
      "<!-- Generated from packages/dev/src/flows by `bun run build`. Do not edit by hand. -->",
  })
}

export const devKit = createFlowKit({
  targets: {
    // The base renders every flow as plain files a front end's skill reads,
    // once per host: that host's conventions (how it asks the user, how it
    // names arguments), with commands under the caller's name.
    claude: hostBase("claude"),
    cursor: hostBase("cursor"),
    codex: hostBase("codex"),
    amp: hostBase("amp"),
  },
  commands: {
    // Commands are TypeScript run directly by node (type stripping), so the
    // plugin ships its sources with no build step and no dependencies.
    invoke: (c) => `node "{{pluginRoot}}/src/commands/${c.file}"`,
    tableIntro:
      "**CLI commands** available via Bash (paths relative to `{{pluginRoot}}/src/commands/`):",
  },
})

export const DEV_COMMANDS = defineCommandCatalog({
  audit: { file: "audit.ts" },
  configure: { file: "configure.ts" },
  evaluate: { file: "evaluate.ts" },
  hooks: { file: "hooks.ts" },
  prototype: { file: "prototype.ts" },
  ready: { file: "ready.ts" },
  server: { file: "server.ts" },
  sync: { file: "sync.ts" },
  tickets: { file: "tickets.ts" },
  work: { file: "work.ts" },
})

export type DevTargetName = (typeof devKit.targetNames)[number]

const INTEGRATIONS_USAGE =
  "`integrations <capability>... [--optional]` prints the entries configured for a capability, with their values and ops"

/** The `configure` command entry for a flow that reads only integrations. */
export const CONFIGURE_INTEGRATIONS = {
  description: `${INTEGRATIONS_USAGE}. Exits 2 when the repo isn't configured for it`,
  args: "<subcommand>",
}

/** The `configure` command entry for a flow that also reads config values. */
export const CONFIGURE_GET_AND_INTEGRATIONS = {
  description: `\`get <path>... [--optional]\` prints configured values (\`null\` for an unset one with \`--optional\`); ${INTEGRATIONS_USAGE}. Both exit 2 when the repo isn't configured for what's asked`,
  args: "<subcommand>",
}

/**
 * Where a flow keeps its files: the worktree's private git dir, so they never
 * land in the tree and each worktree has its own.
 */
export function flowDir(flow: string): string {
  return `\`git rev-parse --absolute-git-dir\` plus \`/agent-flows/${flow}\``
}

/**
 * Prose for a step that runs commands on files in its `flowDir`: they run from
 * the checkout, with the files given by path, never from that folder.
 */
export const RUN_FROM_ROOT =
  "Run every command from the repo's root (`git rev-parse --show-toplevel`), giving it the files in `<dir>` by their absolute paths. Don't `cd` into `<dir>`: it's inside the git dir, not the checkout."

/**
 * Prose for a step that reads configuration with `configure.ts get` or
 * `configure.ts integrations`: what to do when the repo isn't configured for
 * it. Every config-reading step uses this, so every flow fails the same way.
 */
export const REQUIRE_CONFIG =
  "If it exits with status 2 and prints `\"configured\": false`, stop this command here. Relay its `message`: the repo isn't set up for these commands yet, its config is invalid (`issues`), or it doesn't set what this command needs (`missing`: config paths, or capabilities with no integration). Tell the user to run `{{cmd}}configure` (naming the missing sections or capabilities, if any) and then re-run this command. Don't guess the values instead."

/**
 * Prose for a step that takes flags out of the arguments: what to do with one
 * the command doesn't take. Flags are read, not parsed, so without this a
 * mistyped flag is silently dropped. Only the entry skill's flag step uses it:
 * phases get the arguments already checked.
 */
export const UNKNOWN_FLAGS =
  "Any other argument that starts with `--` is a flag this command doesn't take: name it, print the usage block from `help`, and stop, rather than running without it. A `--` inside pasted notes, a quoted value, or a command the notes quote (`git push --force`) is part of that text, not a flag."

/**
 * Prose for using what `configure.ts integrations` returns. Flows name
 * capabilities and ops, never a vendor or its CLI, so a repo's choice of
 * integrations (and how many) changes nothing in the skill.
 */
export const USE_INTEGRATIONS =
  "Each entry is one configured integration, or one instance of an integration configured more than once (two repositories on one host, told apart by `instance`): its `values`, its `access` (how this machine can reach it), and its `ops`. An op says how that integration does the job, with config values already filled in and `<N>`-style placeholders for you to fill: one string when it's the same however you reach the integration, else one variant per way to reach it. For each op, use the first variant, in the order the op lists them, whose way works here: `script` (an adapter: the op as code, built in or the repo's own; run it, and when it exits 3 it can't run here, so go on to the next), `mcp` when this session has tools from an MCP server whose name contains `access.mcp.server` (tools that are deferred, or from a server still connecting, count: search for them with your tool search before deciding they're missing), `cli` when `access.cli.ready` (installed and signed in), `api` when `access.api.ready` (the variant reads the token from the variable `access.api.token` names; never print or echo a token). Whether a way works is settled by using it, not only by how it looks: when the chosen variant fails because of the way in (the MCP server errors, disconnects, times out, or asks to sign in; the CLI says it isn't signed in or can't connect; the API answers 401, 403, 429, or 5xx, or doesn't answer), go on to the next variant the op lists, and say in the report which way failed and which one did the work. A failure from the integration itself (not found, a rejected value, a conflict, a permission the account lacks on that item) isn't one: the next way would fail the same, so handle it as the op says. Before falling back from a variant that writes (creates, updates, comments, merges), check with the op's read, or the integration's, whether the write landed anyway, so the next way doesn't do it twice. Most ops list MCP, then CLI, then API; one that lists them otherwise does so because that way is more exact. An op given as `unsupported` is one that integration has nothing for: skip what needs it, and say so in the report with its reason. Run the chosen variant as given rather than a tool you know. When no variant of an op works, having tried each whose way looked available, don't improvise one: tell the user what would make it work (connect the MCP server, install the CLI or sign in with `access.cli.auth`, or set the token variable) and treat that action as unavailable. An entry with a `problem` is missing a value only this machine can supply (its ops still show that value's `{placeholder}`): don't run an op that needs it or guess the value; tell the user the problem, which says how to fix it, and treat what needs it as unavailable. An entry's `level`, for a capability that has levels, is how far the team lets flows go with that integration (set by configure, from the capability's levels); never do more with it than its level allows. A capability can have several integrations, and the skill works the same with any of them."

/**
 * Prose for finding a branch's parent: what it diffs against, opens its pull
 * request into, and catches up to. Every flow that reads a parent uses this,
 * so a parent that already merged is caught the same way everywhere. Needs
 * `<base>` and the stacking and source-control entries.
 */
export const STACK_PARENT =
  "With a stacking entry, its `parent` op. When that succeeds and names a branch other than `<base>`, check it hasn't already merged: the source-control entry's `branchPr` op for it (with no source-control entry, skip the check). Merged means it landed, so `<parent>` is the base that pull request merged into, and `<landed>` is the old parent: `{{cmd}}sync` moves the branch off it (until then, the branch still holds the landed parent's commits, so compare its own work against `<landed>`, not `<parent>`). Otherwise `<parent>` is the branch the op named. When there's no stacking entry, or its `parent` op fails (the branch isn't tracked): the pull request's base branch when there's a pull request, else `<base>`."

/** What the names in a capped check's log file stand for. */
export const CHECK_LOG_NAME =
  "In the log's name, `<package>` is the package's directory name (`root` for the repository root) and `<step>` the check's (`lint`, `typecheck`, `test`), so no two checks share a log."

/**
 * How a check's output stays out of context: everything to a log, and only
 * warnings, errors, and the summary back, or the tail when it fails.
 */
export const CAPPED_CHECK = `(<command>) > <logDir>/<package>-<step>.log 2>&1 && { grep -iE "(warning|error)" <logDir>/<package>-<step>.log | head -20; tail -10 <logDir>/<package>-<step>.log; } || tail -200 <logDir>/<package>-<step>.log`

/** Which tests a flow runs for a change, for every flow that picks them itself. */
export const RELEVANT_TESTS =
  "the test files that changed, the tests next to each changed file, and the tests that import one directly, through the test runner's own selection when it has one (`--changed <mergeBase>`, `related`)"

/** What a flow's local checks may never do. */
export const SAFE_CHECKS =
  "**Never** run a script that deploys, publishes, migrates, or writes to a database or shared service, even as part of a build: read a `build` or `validate` script before running it, and use a side-effect-free variant (or skip it and say so) when it has one of those steps."

/** The `hooks` command entry: every flow but configure runs the general points. */
export const HOOKS_COMMAND = {
  description:
    "`run <point>... --flow <flow>` runs the repo's hooks at those points, in order, and prints what to do next: `done`, a task for you (`agent`), a failure that stops the command (`stop`), or a hook still running (`running`)",
  args: "<subcommand>",
}

/**
 * Prose for acting on what `hooks.ts run` prints. Every point uses it, so a
 * hook's task gets the same rules wherever it runs.
 */
export const HOOK_RESULTS =
  "It prints JSON with a `status`. `done`: carry on; `failures`, if any, are hooks that failed at a point that reports them rather than stops, so name them in the report. `agent`: a hook handed you `agent.task` (a prompt from the config, or what a check printed when it exited 2). Do it now, under this command's own rules (the same bar as any fix, and nothing they forbid), then run the same command again with `--after <agent.resume>` for the rest (with `agent.recheck`, that first runs the hook's check again, and it fails like any check when the task didn't satisfy it); a task you can't do with confidence is a stop: say so, and ask. With `agent.recheck` `report`, the task is a list of findings: fix each one you can with confidence and leave the rest, which is not a stop; the check runs again, and what it still finds comes back in `open` rather than as a failure. `open`, in any call's output, lists those findings by hook (`name`, `output`): keep each for the report, where it's listed as open under its hook's name. `stop`: a hook failed (after its fix, when it has one): stop this command and show the user `stop.name` and `stop.output` (the full log is at `stop.log`). `running`: a hook was still running when `--max-wait` ran out, and goes on running: run the same command again with `--wait <running.resume>` in place of any `--after`, until the status is another one, relaying `running.name` and how long it has run. When the host limits how long one command runs, add `--max-wait <a bit under that limit, in seconds>` to every `hooks.ts run`. An exit of 2 means bad arguments or an invalid config: relay its message and stop."

/**
 * The flow-wide rule for the general hooks, and the flow's own `after` point
 * when it has one. `extra` is the flags the flow passes at the end besides its
 * mode (`--base <mergeBase>`), and `note` says when it passes them.
 */
export function hooksInvariant(
  flow: string,
  options: { afterPoint?: boolean; extra?: string; note?: string } = {},
): string {
  const extra = options.extra ? ` ${options.extra}` : ""
  const note = options.note ? ` ${options.note}` : ""
  const points = options.afterPoint ? `${flow}.after after` : "after"
  return `**Run the repo's hooks around this command.** Skip this when the mode is \`help\`, or when another of these commands is running this one (it runs its own). Once the mode is known, before the first step's work: \`{{command:hooks}} run before --flow ${flow} --mode <mode>\`. When the command ends, finished or stopped, just before its report or before telling the user why it stopped: \`{{command:hooks}} run ${points} --flow ${flow} --mode <mode>${extra} --outcome <success, when it did its job, else failure>\`, leaving out a flag whose value isn't known yet.${note} ${HOOK_RESULTS} At the end, a \`stop\` can't happen: report the \`failures\`. When \`ran\` lists any hook, say in the report which ran at each point, what any task for you changed, what failed, and every finding a hook's \`open\` left, as open; when no point ran one, leave hooks out of the report.`
}

/**
 * Who creates a schema change's database migration, for the flows that can
 * edit the branch. `onAsk` is what the flow does when it may not create one.
 */
export function migrationRule(onAsk: string): string {
  return `**Database migrations follow the repo's policy,** the plan's \`migrations.policy\` (the config's \`ready.migrations\`). \`create\`: when a schema change has no migration, create it. \`ask\`: never create one; ${onAsk}. \`unset\`: \`create\` when the repo's agent instructions explicitly tell agents to create or generate the migration for a schema change, else \`ask\` (instructions that only describe how migrations work, or that conflict, are \`ask\`). A set policy wins over the agent instructions. **To create one,** run the plan's \`migrations.command\`, else the command the agent instructions name, else the package's own generate script, after reading what it runs: it must only write the file. Write one by hand only where the instructions say migrations are handwritten. Then read the whole file: it must hold this branch's schema change and nothing else. When no command is clear, the command asks a question the diff doesn't answer (a rename or a new column), or the file drops or rewrites data, could fail on existing rows, or needs a backfill, don't guess: ${onAsk}, and leave any generated file uncommitted and say where it is. **Under every policy:** never edit, rename, or delete a migration that's already merged or applied anywhere but a local dev database (when you can't tell, treat it as applied); a correction is a new migration. Never apply one to a shared or production database, and apply one to a local dev database only when the agent instructions say to and you've confirmed the connection is local.`
}
