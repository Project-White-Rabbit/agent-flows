import { hookField } from "../hooks.ts"
import type { SectionSpec } from "../types.ts"

export const hooks: SectionSpec = {
  path: "hooks",
  name: "General hooks",
  purpose:
    "The repo's own steps around every command but configure, and the teardown finish and cancel share; a flow's own steps are in its section (`ready`, `finish`)",
  fields: [
    hookField("hooks.before"),
    hookField("hooks.after"),
    hookField("hooks.teardown"),
  ],
  lookup:
    "Leave it out unless something must happen around every command (setting up the worktree's environment before, a notification after) or the branch's worktree sets up something of its own to tear down. Set `teardown` for what's torn down by hand once a branch's work is over today (a database branch, dev servers, a marker a workspace app reads): finish runs it after a merge and when there's nothing to land, cancel when it closes, so it's written once. A step for one flow goes in that flow's section",
}
