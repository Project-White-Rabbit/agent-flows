import { describe, expect, it } from "vitest"
import { sectionOf, workspacesIn } from "./adapter.ts"
import { superset } from "./spec.ts"

const ROOT = "/Users/sam/.superset/worktrees/web/fix-login"

function ws(id: string, fields: Record<string, unknown> = {}) {
  return {
    id,
    name: `ws ${id}`,
    branch: `sam/${id}`,
    projectId: "p-web",
    tags: "",
    worktreePath: `/Users/sam/.superset/worktrees/web/${id}`,
    archivedAt: null,
    ...fields,
  }
}

const list = (...rows: object[]) => JSON.stringify(rows)

describe("superset workspaces adapter", () => {
  it("reads a string `tags` as the whole section name", () => {
    // `ws list` gives one string: `tags[0]` would be "n".
    const [row] = workspacesIn(list(ws("a", { tags: "new group" })), {
      project: "p-web",
    })
    expect(row.section).toBe("new group")
  })

  it("reads a list `tags` as its first name", () => {
    expect(
      workspacesIn(list(ws("a", { tags: ["new group"] })), {
        project: "p-web",
      })[0].section,
    ).toBe("new group")
    expect(sectionOf(["", " tech debt "])).toBe("tech debt")
  })

  it("reads empty `tags` as no section", () => {
    for (const tags of ["", "  ", [], [""], null, undefined]) {
      expect(sectionOf(tags)).toBeNull()
    }
  })

  it("keeps another project's workspace, with the section it's in there", () => {
    const rows = workspacesIn(
      list(
        ws("a", { tags: "p1" }),
        ws("b", { projectId: "p-api", tags: "deprecated" }),
      ),
      { project: "p-web" },
    )
    expect(rows.map((r) => [r.id, r.section])).toEqual([
      ["a", "p1"],
      ["b", "deprecated"],
    ])
  })

  it("names the project of a workspace in another repository", () => {
    const rows = list(
      ws("a", { projectName: "web" }),
      ws("b", { projectId: "p-api", projectName: "api" }),
      ws("c", { projectId: "p-old" }),
    )
    expect(
      workspacesIn(rows, { project: "p-web" }).map((r) => r.repository),
    ).toEqual([null, "api", "p-old"])
    // Asked for by name, the project it was asked about is another one.
    expect(
      workspacesIn(rows, { project: "p-api", elsewhere: true }).map(
        (r) => r.repository,
      ),
    ).toEqual(["web", "api", "p-old"])
  })

  it("drops archived workspaces and prints the rows start.json takes", () => {
    expect(
      workspacesIn(
        JSON.stringify({
          workspaces: [
            ws("a", { tags: "p0" }),
            ws("b", { archivedAt: "2026-11-01T00:00:00Z" }),
          ],
        }),
        { project: "p-web" },
      ),
    ).toEqual([
      {
        integration: "superset",
        id: "a",
        name: "ws a",
        branch: "sam/a",
        section: "p0",
        current: false,
        repository: null,
      },
    ])
  })

  it("marks the current one by $SUPERSET_WORKSPACE_ID first", () => {
    const rows = workspacesIn(list(ws("a", { worktreePath: ROOT }), ws("b")), {
      project: "p-web",
      currentId: "b",
      root: ROOT,
    })
    expect(rows.map((r) => [r.id, r.current])).toEqual([
      ["a", false],
      ["b", true],
    ])
  })

  it("marks the current one by its worktree path without it", () => {
    const rows = workspacesIn(
      list(ws("a"), ws("b", { worktreePath: `${ROOT}/` })),
      { project: "p-web", root: ROOT },
    )
    expect(rows.map((r) => [r.id, r.current])).toEqual([
      ["a", false],
      ["b", true],
    ])
  })

  it("fails on output that isn't JSON", () => {
    expect(() => workspacesIn("oops", { project: "p-web" })).toThrow(
      /other than JSON/,
    )
  })

  it("is the spec's adapter, and the cli variant never indexes `tags`", () => {
    expect(superset.adapters?.workspaces).toBeDefined()
    const op = superset.provides.workspaces.workspaces as { cli: string }
    expect(op.cli).toContain("never indexed")
  })
})
