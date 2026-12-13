import type { SectionSpec } from "../types.ts"

export const repo: SectionSpec = {
  path: "repo",
  name: "Repository",
  purpose: "The branch work merges into, for diffs, reviews, and PRs",
  required: true,
  fields: [
    {
      key: "baseBranch",
      description: "Branch feature work merges into",
      example: "main",
      required: true,
    },
    {
      key: "protectedBranches",
      type: "string[]",
      description:
        "Branches besides the base that no flow works on directly, such as a production branch the base is promoted to: sync, ready, finish, and cancel refuse on them",
      example: ["main"],
      pattern: {
        regex: /^[^\s~^:?*[\\]+$/,
        hint: "branch names (`main`, `release/prod`)",
      },
    },
    {
      key: "attribution",
      description:
        "Whether commits and pull requests the flows write carry attribution (a `Co-Authored-By:` trailer, a generated-by line): `instructions` (the default), as the repo's agent instructions and the instructions the session runs under say; `none`, never, even when the session's instructions ask for it, for a repo whose rules forbid it",
      example: "none",
      pattern: {
        regex: /^(instructions|none)$/,
        hint: "`instructions` or `none`",
      },
    },
  ],
  lookup:
    "`git symbolic-ref --short refs/remotes/origin/HEAD`, or ask. Set `protectedBranches` only when the agent instructions name a branch work must never land on directly (a production branch the base is promoted to), and `attribution` to `none` only when they forbid attribution on commits or pull requests",
  detect(ctx) {
    const head = ctx.git([
      "symbolic-ref",
      "--short",
      "refs/remotes/origin/HEAD",
    ])
    if (head) {
      return {
        values: { baseBranch: head.replace(/^origin\//, "") },
        evidence: [`origin/HEAD is ${head}`],
      }
    }
    for (const candidate of ["main", "master"]) {
      if (
        ctx.git(["rev-parse", "--verify", "--quiet", `refs/heads/${candidate}`])
      ) {
        return {
          values: { baseBranch: candidate },
          evidence: [`local branch ${candidate} exists`],
        }
      }
    }
    return undefined
  },
}
