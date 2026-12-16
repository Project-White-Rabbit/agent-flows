// Superset ops as code. `workspaces` reads `superset ws list` itself, so the
// section a workspace is in reaches start-work exactly: `ws list` gives
// `tags` as one string (`"new group"`) where `ws update` gives a list
// (`["new group"]`), and an agent indexing the string got its first letter.
//
// Runtime code: Node built-ins only.

import { spawnSync } from "node:child_process"
import path from "node:path"
import type { Adapter, SessionContext } from "../../config/types.ts"
import { cli } from "../checks.ts"
import { supersetProject } from "./project.ts"

/** A workspace as start.json takes it. */
export type WorkspaceRow = {
  integration: string
  id: string
  name: string
  branch: string | null
  section: string | null
  current: boolean
  /** The project it's in, by name; null in this repository's. */
  repository: string | null
}

/**
 * The sidebar section `tags` names: the whole name, whether Superset gives
 * it as a string or a list of them (the first one that isn't empty). Empty
 * means none.
 */
export function sectionOf(tags: unknown): string | null {
  const names = Array.isArray(tags) ? tags : [tags]
  for (const name of names) {
    if (typeof name === "string" && name.trim() !== "") {
      return name.trim()
    }
  }
  return null
}

/** The list in `ws list --json` output: the top level, or under `workspaces`. */
function listOf(stdout: string): Record<string, unknown>[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    throw new Error(
      "`superset ws list --local --json` printed something other than JSON",
    )
  }
  const list = Array.isArray(parsed)
    ? parsed
    : (parsed as { workspaces?: unknown })?.workspaces
  return Array.isArray(list)
    ? list.filter(
        (w): w is Record<string, unknown> =>
          typeof w === "object" && w !== null,
      )
    : []
}

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined

export type WorkspacesContext = {
  /** The Superset project whose sections count; others' have none here. */
  project: string
  /** `project` is another repository's, asked for by name. */
  elsewhere?: boolean
  /** `$SUPERSET_WORKSPACE_ID`, when this session runs in Superset. */
  currentId?: string
  /** The checkout's top level, for finding the current one without it. */
  root?: string
}

/**
 * Every workspace in `superset ws list --local --json` output that isn't
 * archived, in every project: an issue's workspace can be in another
 * Superset project and still counts as started.
 */
export function workspacesIn(
  stdout: string,
  { project, elsewhere, currentId, root }: WorkspacesContext,
): WorkspaceRow[] {
  const open = listOf(stdout).filter((w) => !w.archivedAt && text(w.id))
  const isCurrent = (w: Record<string, unknown>): boolean =>
    currentId
      ? w.id === currentId
      : root !== undefined &&
        text(w.worktreePath) !== undefined &&
        path.resolve(w.worktreePath as string) === path.resolve(root)
  return open.map((w) => ({
    integration: "superset",
    id: w.id as string,
    name: text(w.name) ?? "",
    branch: text(w.branch) ?? null,
    // Another project's sections aren't this one's.
    section: w.projectId === project ? sectionOf(w.tags) : null,
    current: isCurrent(w),
    repository:
      w.projectId === project && !elsewhere
        ? null
        : (text(w.projectName) ?? text(w.projectId) ?? null),
  }))
}

function git(args: string[]): string | undefined {
  const result = spawnSync("git", args, { encoding: "utf8" })
  return result.status === 0 ? result.stdout.trim() : undefined
}

function sessionAt(root: string): SessionContext {
  return {
    env: process.env,
    root,
    run: async (command, cwd) => {
      const result = spawnSync(command[0], command.slice(1), {
        cwd,
        encoding: "utf8",
        timeout: 10_000,
        maxBuffer: 16 * 1024 * 1024,
      })
      return result.status === 0 ? result.stdout : undefined
    },
  }
}

/** The id of the project `superset projects list` names <repository>. */
function projectNamed(repository: string): string {
  const out = cli("superset", ["projects", "list", "--local", "--json"])
  const parsed: unknown = JSON.parse(out)
  const list = Array.isArray(parsed)
    ? parsed
    : (parsed as { projects?: unknown })?.projects
  const projects = (Array.isArray(list) ? list : []) as Record<
    string,
    unknown
  >[]
  const found =
    projects.find((p) => p.name === repository) ??
    projects.find((p) => p.id === repository)
  if (!found || !text(found.id)) {
    const names = projects.map((p) => text(p.name) ?? text(p.id)).join(", ")
    throw new Error(
      `Superset has no project named \`${repository}\` on this machine (its projects: ${names || "none"})`,
    )
  }
  return found.id as string
}

export const workspaces: Adapter = {
  needs: "cli",
  optional: ["repository"],
  async run({ args }) {
    const root = git(["rev-parse", "--show-toplevel"]) ?? process.cwd()
    let project: string
    if (args.repository) {
      project = projectNamed(args.repository)
    } else {
      const found = await supersetProject(sessionAt(root))
      if ("problem" in found) {
        throw new Error(found.problem)
      }
      project = found.values.project
    }
    const out = cli("superset", ["ws", "list", "--local", "--json"])
    return workspacesIn(out, {
      project,
      elsewhere: args.repository !== undefined,
      currentId: text(process.env.SUPERSET_WORKSPACE_ID),
      root,
    })
  },
}
