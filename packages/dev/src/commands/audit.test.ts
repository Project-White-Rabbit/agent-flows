import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { changes, start } from "./audit.ts"

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

function sh(cwd: string, ...args: string[]): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" })
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")}: ${result.stderr}`)
  }
  return result.stdout
}

function write(root: string, file: string, text: string): void {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  fs.writeFileSync(path.join(root, file), text)
}

/** A `feature` branch with staged, unstaged, untracked, and ignored work. */
function setup(): { root: string; dir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "audit-"))
  dirs.push(root)
  sh(root, "init", "-q", "-b", "main")
  sh(root, "config", "user.email", "t@example.com")
  sh(root, "config", "user.name", "T")
  write(root, ".gitignore", "*.log\n")
  for (const file of ["clean.ts", "staged.ts", "unstaged.ts", "gone.ts"]) {
    write(root, file, "one\n")
  }
  sh(root, "add", "-A")
  sh(root, "commit", "-q", "-m", "base")
  sh(root, "checkout", "-q", "-b", "feature")
  write(root, "staged.ts", "one\nstaged\n")
  sh(root, "add", "staged.ts")
  write(root, "unstaged.ts", "one\nunstaged\n")
  write(root, "new file.ts", "new\n")
  write(root, "run.log", "ignored\n")
  return { root, dir: path.join(root, ".git", "agent-flows", "audit") }
}

describe("start", () => {
  it("changes no file, nothing staged, and no ref", () => {
    const { root, dir } = setup()
    const state = () => [
      sh(root, "status", "--porcelain"),
      sh(root, "diff", "--cached"),
      sh(root, "diff"),
      sh(root, "for-each-ref"),
      sh(root, "rev-parse", "HEAD"),
      sh(root, "stash", "list"),
    ]
    const before = state()
    expect(start(root, dir).branch).toBe("feature")
    changes(root, dir)
    expect(state()).toEqual(before)
    expect(fs.existsSync(path.join(dir, "index"))).toBe(false)
  })

  it("needs a branch with a commit", () => {
    const { root, dir } = setup()
    sh(root, "checkout", "-q", "--detach")
    expect(() => start(root, dir)).toThrow(/HEAD is detached/)
    sh(root, "checkout", "-q", "--orphan", "fresh")
    expect(() => start(root, dir)).toThrow(/fresh has no commits yet/)
  })
})

describe("changes", () => {
  it("lists nothing when only the person's earlier edits are there", () => {
    const { root, dir } = setup()
    start(root, dir)
    expect(changes(root, dir)).toMatchObject({
      branch: "feature",
      headMoved: false,
      files: [],
    })
  })

  it("tells the edits made since from the ones already there", () => {
    const { root, dir } = setup()
    start(root, dir)
    write(root, "clean.ts", "fixed\n")
    write(root, "unstaged.ts", "one\nunstaged\nfixed\n")
    write(root, "new file.ts", "new\nfixed\n")
    write(root, "clean.test.ts", "test\n")
    write(root, "run.log", "more\n")
    fs.rmSync(path.join(root, "gone.ts"))
    const found = changes(root, dir)
    expect(found.files).toEqual([
      { path: "clean.test.ts", status: "added", hadEdits: false },
      { path: "clean.ts", status: "modified", hadEdits: false },
      { path: "gone.ts", status: "deleted", hadEdits: false },
      { path: "new file.ts", status: "modified", hadEdits: true },
      { path: "unstaged.ts", status: "modified", hadEdits: true },
    ])
    const patch = fs.readFileSync(found.patch, "utf8")
    expect(patch).toContain("+fixed")
    expect(patch).not.toContain("+unstaged")
  })

  it("sees the same changes after the person commits, and says HEAD moved", () => {
    const { root, dir } = setup()
    start(root, dir)
    write(root, "clean.ts", "fixed\n")
    sh(root, "add", "-A")
    sh(root, "commit", "-q", "-m", "work")
    expect(changes(root, dir)).toMatchObject({
      headMoved: true,
      files: [{ path: "clean.ts", status: "modified", hadEdits: false }],
    })
  })

  it("refuses on another branch, and before a start", () => {
    const { root, dir } = setup()
    expect(() => changes(root, dir)).toThrow(/no audit started here/)
    start(root, dir)
    sh(root, "checkout", "-q", "-b", "other")
    expect(() => changes(root, dir)).toThrow(
      "this audit started on feature, and other is checked out now: edit nothing here",
    )
  })
})

describe("the command", () => {
  const audit = (cwd: string, ...args: string[]) =>
    spawnSync(
      process.execPath,
      [path.join(import.meta.dirname, "audit.ts"), ...args],
      { cwd, encoding: "utf8" },
    )

  it("works from a subfolder, and exits 2 on another branch", () => {
    const { root } = setup()
    write(root, "src/deep.ts", "x\n")
    const sub = path.join(root, "src")
    expect(audit(sub, "start").status).toBe(0)
    write(root, "clean.ts", "fixed\n")
    expect(JSON.parse(audit(sub, "changes").stdout).files).toEqual([
      { path: "clean.ts", status: "modified", hadEdits: false },
    ])
    sh(root, "checkout", "-q", "-b", "other")
    const moved = audit(sub, "changes")
    expect(moved.status).toBe(2)
    expect(moved.stderr).toContain("this audit started on feature")
    expect(audit(sub, "start", "--nope", "x").status).toBe(2)
  })
})
