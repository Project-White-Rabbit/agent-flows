import type { IntegrationSpec } from "../../config/types.ts"
import { SLUG, SUPERSET_BROWSER_PLACEMENT } from "../patterns.ts"
import { workspaces } from "./adapter.ts"
import { supersetProject } from "./project.ts"

export { supersetProject, supersetProjectIn } from "./project.ts"

/**
 * Where Superset checks out its workspaces by default: `~/.superset/worktrees/`,
 * or `~/.paradev/worktrees/` since it became Paradev. People can move them
 * (its `worktreeBaseDir` setting, or a project's own), so this is only a clue.
 */
export const SUPERSET_WORKTREES = [
  "/.superset/worktrees/",
  "/.paradev/worktrees/",
]

/** Set in Superset's terminals. */
const SUPERSET_ENV = "SUPERSET_WORKSPACE_ID"

/**
 * Whether `superset ws list --json` output has a worktree workspace checked
 * out at `root`. Not a `local` one: that's a repo's main checkout, which other
 * apps may list too, so it says nothing about which app this session is in.
 */
export function hasWorktree(stdout: string, root: string): boolean {
  try {
    const parsed: unknown = JSON.parse(stdout)
    const list = Array.isArray(parsed)
      ? parsed
      : ((parsed as { workspaces?: unknown[] })?.workspaces ?? [])
    return list.some((ws) => {
      const { worktreePath, type } = ws as Record<string, unknown>
      return worktreePath === root && type !== "local"
    })
  } catch {
    return false
  }
}

export const superset: IntegrationSpec = {
  path: "integrations.superset",
  name: "Superset",
  purpose:
    "Local workspaces, each a worktree with a coding agent working in it",
  fields: [
    {
      key: "agent",
      description:
        "Agent preset new workspaces start (claude, codex, …): the team's default, only when the team agreed on one. Each person's own choice goes in this machine's override (`configure local`)",
      example: "claude",
      pattern: SLUG,
    },
    {
      key: "browser",
      description:
        "Where preview opens a page in Superset's browser: `tab` (a tab of its own in the main area, the default), `right`, `left`, `down`, or `up` (split beside the agent's pane, on that side), or `sidebar` (the right sidebar, where Superset puts a new browser). A browser it reuses stays where it is. The team's default, only when the team agreed on one; each person's own choice goes in this machine's override (`configure local`)",
      example: "right",
      pattern: SUPERSET_BROWSER_PLACEMENT,
    },
  ],
  // A Superset project belongs to one Superset organization, and each machine
  // sets it up at its own path, so the id isn't the team's: flows find it
  // where they run (`{project}`) rather than the config holding one person's.
  lookup:
    "Nothing to record: flows find this repository's Superset project on each machine. Check `superset projects list --local --json` has a project whose `path` is this repository's main checkout or whose `repo` is its origin; when none has, say Superset has no project for it here and suggest `superset projects setup <project id> --local --import <main checkout>` (or `superset projects create --local --import <main checkout>`) (never set one up yourself)",
  access: { cli: { bin: "superset", auth: ["superset", "auth", "whoami"] } },
  machine: { keys: ["project"], resolve: supersetProject },
  session: {
    env: [SUPERSET_ENV],
    check: {
      command: ["superset", "ws", "list", "--local", "--json"],
      matches: hasWorktree,
    },
  },
  provides: {
    browser: {
      openUrl: {
        cli: "Placement `{browser|tab}`. Show the page only in a pane the person can see, and not with `superset browser open` (unless the CLI has no `panes`), whose default can land in a browser pane an agent opened for its own automation and the person never looks at. First `superset panes list --workspace <workspace> --json`, the layout the person sees: the agent's pane is the one in `tabs` whose `terminalId` is `$SUPERSET_TERMINAL_ID`. A browser pane (`kind` `browser`) in that layout where the placement puts one (in `tabs` for `tab`, `right`, `left`, `down`, or `up`; in `sidebar.tabs` for `sidebar`) is the one to reuse: `superset browser navigate --workspace <workspace> --pane <its paneId> --url <url> --json`, then `superset panes focus --workspace <workspace> --pane <its paneId> --json`, and it stays where it is. A browser pane `superset browser list` shows that isn't in the layout is an agent's: leave it alone. With none to reuse, `superset panes open browser --workspace <workspace> --url <url> --json`: it opens <url> in the right sidebar, reusing the sidebar's browser tab, and shows it. Then place it: for `tab`, `superset panes move --workspace <workspace> --pane <its paneId> --main --json` (a tab of its own in the main area; the move gives the pane a new id, the browser pane `superset panes list` now shows); for `right`, `left`, `down`, or `up`, `superset panes move --workspace <workspace> --pane <its paneId> --to <the agent's pane id> --direction {browser|tab} --json`, so it opens beside the agent's pane; for `sidebar`, leave it there. Its paneId is the one the open printed, else the browser pane `superset panes list` now shows in `sidebar.tabs`. On a CLI with no `panes` command (`superset panes --help` fails), `superset browser open --workspace <workspace> --url <url> --target new-tab --show --json`",
      },
    },
    workspaces: {
      // Also an adapter (`adapter.ts`), run first: it reads `tags` whether
      // it's a string or a list, so an agent never indexes the string.
      workspaces: {
        cli: "`superset ws list --local --json`, keeping every one with no `archivedAt`, in every project, not only `{project}`: an issue's workspace can be in another Superset project (the same repository set up twice, or work moved between them), and it still counts as started. With <repository>, the same list. Each has `id`, `name`, `branch`, `projectId`, and `tags`, which names its sidebar section: take the section name as given, never indexed, since `ws list` gives it as one string (`\"new group\"`, the whole name) and other commands as a list (`[\"new group\"]`, its first entry); empty is none. A workspace whose `projectId` isn't `{project}` has no `section` here, since that project's sections aren't this one's, and its `repository` is its `projectName` (null for a workspace in `{project}`). This session runs in the one whose `id` is `$SUPERSET_WORKSPACE_ID`, or, with that unset, whose `worktreePath` is `git rev-parse --show-toplevel`",
      },
      repositories: {
        cli: "`superset projects list --local --json` (a list, or one under `projects`): each project's `name` (else its `id`) as `name`, its `repo` as `remote` (a URL turned into `<host>/<owner>/<repo>`), and its `path`; `current` for the one whose `id` is `{project}`",
      },
      renameWorkspace: {
        cli: "`superset ws update <id> --local --json --name <name>`, adding `--tag <section>` for a section or `--clear-tags` for `none` (a tag files the workspace in the sidebar section of that name, making it)",
      },
      createWorkspace: {
        cli: "`superset ws create --local --json --project {project} --name <name> --branch <branch> --base-branch <base> --agent {agent|claude} --prompt \"$(cat <prompt-file>)\"`. With <repository>, pass in place of `{project}` the `id` of the project in `superset projects list --local --json` whose `name` or `id` is <repository> (none: say so, listing the names, and open nothing), and for <base>, when none is given, that project's default branch, from `git -C <its path> symbolic-ref --short refs/remotes/origin/HEAD` without the `origin/`. Add `--skip-branch-prefix` when <exact> is `yes` (otherwise the branch goes under the project's branch prefix) and `--tag <section>` when a section is given (a tag files the workspace in the sidebar section of that name, making it). With <pr>, pass `--pr <pr>` in place of `--branch`, `--base-branch`, and `--skip-branch-prefix`: it checks out the pull request's verified head. It prints JSON whose `workspace` (or the top level) has `id`, `branch`, and `worktreePath`",
      },
    },
  },
  adapters: { workspaces },
  detect(ctx) {
    const worktrees = ctx.git(["worktree", "list", "--porcelain"]) ?? ""
    const count = worktrees
      .split("\n")
      .filter(
        (line) =>
          line.startsWith("worktree ") &&
          SUPERSET_WORKTREES.some((part) => line.includes(part)),
      ).length
    const evidence = [
      ...(ctx.env[SUPERSET_ENV] ? ["this session runs in Superset"] : []),
      ...(count > 0
        ? [`${count} git worktree(s) in Superset's default folder`]
        : []),
    ]
    return evidence.length > 0 ? { values: {}, evidence } : undefined
  },
}
