// Which Superset project this checkout is on this machine. Its own module so
// both the spec and its adapter use it without importing each other.
//
// Runtime code: Node built-ins only.

import type { MachineValues, SessionContext } from "../../config/types.ts"
import {
  type Checkout,
  checkoutOf,
  pickEntry,
  remoteKey,
  where,
} from "../local-repo.ts"
import { SLUG } from "../patterns.ts"

type SupersetProject = {
  id?: unknown
  name?: unknown
  path?: unknown
  repo?: unknown
}

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined

/**
 * This repository's project in `superset projects list --local --json`
 * output, or why there's none.
 */
export function supersetProjectIn(
  stdout: string,
  checkout: Checkout,
): MachineValues {
  let projects: SupersetProject[]
  try {
    const parsed: unknown = JSON.parse(stdout)
    const list = Array.isArray(parsed)
      ? parsed
      : (parsed as { projects?: unknown })?.projects
    projects = Array.isArray(list) ? (list as SupersetProject[]) : []
  } catch {
    return {
      problem:
        "`superset projects list --local --json` printed something other than JSON.",
    }
  }
  const found = pickEntry(
    // Ids land in shell commands: only ones a config field would allow.
    projects.filter((p) => SLUG.regex.test(text(p.id) ?? "")),
    checkout,
    {
      pathOf: (p) => text(p.path),
      keysOf: (p) => [remoteKey(text(p.repo))],
    },
  )
  if ("entry" in found) {
    return { values: { project: text(found.entry.id) as string } }
  }
  const at = where(checkout)
  if ("ambiguous" in found) {
    const listed = found.ambiguous
      .map((p) => `${text(p.name) ?? text(p.id)} (${text(p.path)})`)
      .join(", ")
    return {
      problem: `Superset has several projects on this machine for this repository's origin, none at ${at}: ${listed}. Remove the extra ones, or set this checkout up with \`superset projects setup <project id> --local --import ${at}\`.`,
    }
  }
  return {
    problem: `Superset has no project for this repository (${at}) on this machine. Adopt your team's with \`superset projects setup <project id> --local --import ${at}\`, or add one with \`superset projects create --local --import ${at}\` (or from Superset's app), then run this again.`,
  }
}

/**
 * Which Superset project this checkout is, on this machine: the one whose
 * `path` is the main checkout, else the one whose `repo` is origin. Never
 * sets one up.
 */
export async function supersetProject(
  session: SessionContext,
): Promise<MachineValues> {
  const checkout = await checkoutOf(session)
  const out = await session.run(
    ["superset", "projects", "list", "--local", "--json"],
    session.root,
  )
  return out === undefined
    ? {
        problem:
          "Couldn't list Superset's projects (`superset projects list --local --json` failed). Superset must be running and signed in: check `superset auth whoami`.",
      }
    : supersetProjectIn(out, checkout)
}
