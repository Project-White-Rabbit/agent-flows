// The audit flow's deterministic part: telling its own edits from the ones the
// person already had uncommitted. Audit leaves its fixes in the working tree,
// so `git diff` alone can't say whose a change is. `start` records the whole
// working tree as a git tree object, and `changes` diffs against it.
//
// Neither touches the working tree, the index, HEAD, or any ref: the tree is
// written through a copy of the index, and nothing points at it, so git prunes
// it in time.

import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import {
  type Flags,
  isMain,
  parseFlags,
  printJson,
  readJson,
  requireGitPath,
  runMain,
  runSubcommand,
  stateDir,
  UsageError,
} from "./lib.ts"

/** The working tree when an audit started. */
export type Snapshot = {
  branch: string
  head: string
  /** The tracked and untracked files as they were, as a tree object. */
  tree: string
  at: string
}

export type ChangedFile = {
  path: string
  status: "added" | "modified" | "deleted"
  /** The person had uncommitted edits in it when the audit started. */
  hadEdits: boolean
}

export type Changes = {
  branch: string
  /** HEAD moved since the start: someone committed, and audit never does. */
  headMoved: boolean
  files: ChangedFile[]
  /** The whole diff since the start. */
  patch: string
}

function git(
  cwd: string,
  args: string[],
  env: Record<string, string> = {},
): string {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, ...env },
  })
  if (result.error || result.status !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed: ${(result.error?.message ?? result.stderr).trim()}`,
    )
  }
  return result.stdout
}

function where(root: string): { branch: string; head: string } {
  const read = (...args: string[]) => {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8" })
    return result.status === 0 ? result.stdout.trim() : ""
  }
  const branch = read("symbolic-ref", "--quiet", "--short", "HEAD")
  if (!branch) {
    throw new UsageError("HEAD is detached: check out a branch first")
  }
  const head = read("rev-parse", "--verify", "--quiet", "HEAD")
  if (!head) {
    throw new UsageError(`${branch} has no commits yet`)
  }
  return { branch, head }
}

/**
 * The working tree as a tree object: every tracked and untracked file as it is
 * on disk, ignored ones left out. It stages into a copy of the index, so what
 * the person has staged stays as it was.
 */
export function workingTree(root: string, dir: string): string {
  fs.mkdirSync(dir, { recursive: true })
  const copy = path.join(dir, "index")
  const index = git(root, [
    "rev-parse",
    "--path-format=absolute",
    "--git-path",
    "index",
  ]).trim()
  fs.rmSync(copy, { force: true })
  if (fs.existsSync(index)) {
    fs.copyFileSync(index, copy)
  }
  try {
    git(root, ["add", "--all"], { GIT_INDEX_FILE: copy })
    return git(root, ["write-tree"], { GIT_INDEX_FILE: copy }).trim()
  } finally {
    fs.rmSync(copy, { force: true })
  }
}

/** Record the working tree an audit starts from, replacing an earlier run's. */
export function start(root: string, dir: string, now = new Date()): Snapshot {
  const snapshot = {
    ...where(root),
    tree: workingTree(root, dir),
    at: now.toISOString(),
  }
  fs.writeFileSync(
    path.join(dir, "snapshot.json"),
    `${JSON.stringify(snapshot, null, 2)}\n`,
  )
  return snapshot
}

const STATUSES: Record<string, ChangedFile["status"]> = {
  A: "added",
  D: "deleted",
}

/**
 * What changed in the working tree since `start`. Fails when another branch is
 * checked out by now, so a fix can't land on the wrong one.
 */
export function changes(root: string, dir: string): Changes {
  const file = path.join(dir, "snapshot.json")
  if (!fs.existsSync(file)) {
    throw new UsageError("no audit started here: run `audit.ts start` first")
  }
  const before = readJson<Snapshot>(file)
  const { branch, head } = where(root)
  if (branch !== before.branch) {
    throw new UsageError(
      `this audit started on ${before.branch}, and ${branch} is checked out now: edit nothing here`,
    )
  }
  const after = workingTree(root, dir)
  const fields = (...args: string[]) =>
    git(root, ["diff", "--no-renames", "-z", ...args])
      .split("\0")
      .filter(Boolean)
  const edited = new Set(fields("--name-only", before.head, before.tree))
  const listed = fields("--name-status", before.tree, after)
  const files: ChangedFile[] = []
  for (let i = 0; i + 1 < listed.length; i += 2) {
    const name = listed[i + 1] as string
    files.push({
      path: name,
      status: STATUSES[listed[i] as string] ?? "modified",
      hadEdits: edited.has(name),
    })
  }
  const patch = path.join(dir, "changes.patch")
  fs.writeFileSync(
    patch,
    git(root, ["diff", "--no-ext-diff", "--binary", before.tree, after]),
  )
  return { branch, headMoved: head !== before.head, files, patch }
}

const USAGE = `Usage: audit.ts <subcommand>

  start
      Record the working tree an audit starts from (the person's staged,
      unstaged, and untracked work included): {"branch", "head", "tree", "at"}.
      Changes no file, nothing staged, and no ref.

  changes
      What changed in the working tree since start: {"branch", "headMoved",
      "files": [{"path", "status", "hadEdits"}], "patch"}. hadEdits: the person
      had uncommitted edits in the file when the audit started. patch: a file
      holding the diff. Exits 2 when another branch is checked out now.

Both keep their files in the worktree's git dir.`

export function main(argv: string[]): void {
  const at = (): [string, string] => [
    requireGitPath("--show-toplevel"),
    stateDir("audit"),
  ]
  runSubcommand<Flags>(
    argv,
    USAGE,
    {
      start: () => printJson(start(...at())),
      changes: () => printJson(changes(...at())),
    },
    (rest) => {
      const flags = parseFlags(rest)
      for (const name of flags.keys()) {
        throw new UsageError(`audit.ts takes no --${name}`)
      }
      return flags
    },
  )
}

if (isMain(import.meta.filename)) {
  runMain(() => main(process.argv.slice(2)))
}
