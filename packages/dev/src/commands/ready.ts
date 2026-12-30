// The ready flow's deterministic parts: what the branch touches, so local
// checks stay scoped to it, and the CI passes after each push, so settling,
// the timeout, and the stall guard read the same on every host.
//
// CI state lives in the repo's git common dir, one file per branch, like
// sync's, so a pass started in one worktree is the same pass in another.
// Check logs go in the worktree's own git dir.

import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { globRegex } from "../config/hooks.ts"
import { matchingRules } from "../config/rules.ts"
import {
  CHECK_STATES,
  type Check,
  type CheckState,
} from "../integrations/checks.ts"
import { loadConfig, repoRoot } from "./configure.ts"
import {
  isMain,
  parseFlags,
  printJson,
  readJson,
  readStdin,
  requiredFlag,
  requireGitPath,
  run,
  runMain,
  stateDir,
  USAGE_EXIT,
  UsageError,
} from "./lib.ts"
import { readBranchState, writeBranchState } from "./sync.ts"

/** How long a pass waits for its checks to settle. */
export const DEFAULT_TIMEOUT = 900

/** How often `ci wait` asks for the checks. */
export const DEFAULT_INTERVAL = 30

/**
 * How long a pushed commit may show no checks at all before ready takes it
 * that the repo runs none on it, rather than that they haven't started.
 */
export const NO_CHECKS_GRACE = 180

/**
 * The same, for a repo with no CI config at all: one poll, so a status an
 * outside app posts a moment after the push still counts.
 */
export const NO_CI_CONFIG_GRACE = DEFAULT_INTERVAL

/**
 * Files and directories whose presence means something runs checks on a
 * pushed commit: CI systems, and apps that post a status without a workflow.
 */
const CI_CONFIG_FILES = [
  ".gitlab-ci.yml",
  ".circleci",
  ".travis.yml",
  "azure-pipelines.yml",
  ".azure-pipelines",
  "bitbucket-pipelines.yml",
  ".buildkite",
  "buildkite.yml",
  "Jenkinsfile",
  ".drone.yml",
  ".woodpecker.yml",
  ".woodpecker",
  "appveyor.yml",
  ".appveyor.yml",
  ".semaphore",
  "cloudbuild.yaml",
  "cloudbuild.yml",
  "buildspec.yml",
  "codemagic.yaml",
  "vercel.json",
  "netlify.toml",
]

/** Directories whose YAML files are workflows. */
const CI_WORKFLOW_DIRS = [
  ".github/workflows",
  ".gitea/workflows",
  ".forgejo/workflows",
]

/** Whether the repo at `root` has any CI config, so a pushed commit may get checks. */
export function hasCiConfig(root: string): boolean {
  if (CI_CONFIG_FILES.some((file) => fs.existsSync(path.join(root, file)))) {
    return true
  }
  return CI_WORKFLOW_DIRS.some((dir) => {
    try {
      return fs
        .readdirSync(path.join(root, dir))
        .some((file) => /\.ya?ml$/i.test(file))
    } catch {
      return false
    }
  })
}

/** Passes kept per branch; older ones only matter to the stall guard. */
const KEPT_PASSES = 20

// --- git ---------------------------------------------------------------------

function git(args: string[], cwd?: string): string | undefined {
  const result = run("git", args, cwd)
  return result.status === 0 ? result.stdout.trim() : undefined
}

function lines(text: string | undefined): string[] {
  return (text ?? "").split("\n").filter(Boolean)
}

function currentBranch(): string {
  const branch = git(["symbolic-ref", "--quiet", "--short", "HEAD"])
  if (!branch) {
    throw new UsageError("HEAD is detached: check out a branch first")
  }
  return branch
}

function refExists(ref: string, cwd?: string): boolean {
  return git(["rev-parse", "--verify", "--quiet", ref], cwd) !== undefined
}

// --- plan --------------------------------------------------------------------

/** Files that make a directory a package, for the languages ready knows. */
export const MANIFESTS = [
  "package.json",
  "pyproject.toml",
  "go.mod",
  "Cargo.toml",
  "Gemfile",
  "composer.json",
  "mix.exs",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
]

/** Package scripts that fix or check code, by name (`lint`, `test:unit`). */
export const CHECK_SCRIPT =
  /^(lint|format|fmt|fix|check|checks|validate|verify|typecheck|type-check|types|tsc|test|tests|build|knip)([:-].*)?$/

/** The files agents read for a directory's rules. */
export const INSTRUCTION_FILES = ["AGENTS.md", "CLAUDE.md"]

const LOCKFILES: [string, string][] = [
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
]

export type Package = {
  /** Repo-relative, `.` for the root. */
  dir: string
  manifest: string
  /** How to run a script: `bun run`, `pnpm run`, … (JavaScript only). */
  run?: string
  /** Scripts that fix or check code, name → command (JavaScript only). */
  scripts?: Record<string, string>
  /** Changed files in it. */
  changed: number
}

/** Each directory from `dir` up to the root, `dir` first; `.` is the root. */
function ancestors(dir: string): string[] {
  const out: string[] = []
  let current = dir
  while (current && current !== "." && current !== "/") {
    out.push(current)
    current = path.posix.dirname(current)
  }
  out.push(".")
  return out
}

function packageManager(
  root: string,
  dir: string,
  manifest: Record<string, unknown>,
): string {
  for (const candidate of ancestors(dir)) {
    for (const [lockfile, tool] of LOCKFILES) {
      if (fs.existsSync(path.join(root, candidate, lockfile))) {
        return tool
      }
    }
  }
  const declared =
    typeof manifest.packageManager === "string"
      ? manifest.packageManager.split("@")[0]
      : undefined
  return declared && ["bun", "pnpm", "yarn", "npm"].includes(declared)
    ? declared
    : "npm"
}

function readPackage(root: string, dir: string, manifest: string): Package {
  const pkg: Package = { dir, manifest, changed: 0 }
  if (manifest !== "package.json") {
    return pkg
  }
  let parsed: Record<string, unknown> = {}
  try {
    parsed = JSON.parse(
      fs.readFileSync(path.join(root, dir, manifest), "utf8"),
    ) as Record<string, unknown>
  } catch {
    return pkg
  }
  const scripts =
    parsed.scripts && typeof parsed.scripts === "object"
      ? (parsed.scripts as Record<string, unknown>)
      : {}
  pkg.run = `${packageManager(root, dir, parsed)} run`
  pkg.scripts = Object.fromEntries(
    Object.entries(scripts).filter(
      (entry): entry is [string, string] =>
        CHECK_SCRIPT.test(entry[0]) && typeof entry[1] === "string",
    ),
  )
  return pkg
}

/**
 * The package each changed file belongs to: the nearest directory above it
 * with a manifest. A file under no package (a root README with no root
 * manifest) belongs to none.
 */
export function touchedPackages(root: string, files: string[]): Package[] {
  const found = new Map<string, Package>()
  for (const file of files) {
    for (const dir of ancestors(path.posix.dirname(file))) {
      const manifest = MANIFESTS.find((name) =>
        fs.existsSync(path.join(root, dir, name)),
      )
      if (manifest) {
        const pkg = found.get(dir) ?? readPackage(root, dir, manifest)
        pkg.changed++
        found.set(dir, pkg)
        break
      }
    }
  }
  return [...found.values()].sort((a, b) => a.dir.localeCompare(b.dir))
}

/**
 * Agent instruction files at the root and above every changed file, then the
 * path-scoped rule files (`.claude/rules`, `.cursor/rules`) whose globs match
 * a changed file.
 */
export function instructionFiles(root: string, files: string[]): string[] {
  const dirs = new Set(
    files.flatMap((file) => ancestors(path.posix.dirname(file))),
  )
  dirs.add(".")
  const always = [...dirs]
    .flatMap((dir) =>
      INSTRUCTION_FILES.map((name) => path.posix.join(dir, name)),
    )
    .filter((file) => fs.existsSync(path.join(root, file)))
    .sort(
      (a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b),
    )
  return [...always, ...matchingRules(root, [...dirs], files)]
}

export type ReadyCommands = {
  /** True when the config's `ready` section sets `fix`, `checks`, or `tests`. */
  configured: boolean
  fix: string[]
  checks: string[]
  /** The `tests` template, `{tests}` left for the agent to fill. */
  tests?: string
  /** Commands left out because their `{files}` matched no changed file. */
  dropped?: string[]
}

/** A word for `sh`: single-quoted, any `'` written as `'\''`. */
export function shellQuote(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word)
    ? word
    : `'${word.replaceAll("'", "'\\''")}'`
}

/** `{files}`, or `{files:<glob>}`: a glob without a `/` matches the file name. */
const FILES_PLACEHOLDER = /\{files(?::([^}]+))?\}/g

/**
 * A command with `{base}` and `{files}` filled in, or undefined when it names
 * `{files}` and none of the files match (so `black {files:*.py}` doesn't run
 * on a branch that changed no Python).
 */
export function fillCommand(
  command: string,
  mergeBase: string,
  files: string[],
): string | undefined {
  let empty = false
  const filled = command
    .replaceAll("{base}", mergeBase)
    .replace(FILES_PLACEHOLDER, (_, glob: string | undefined) => {
      const regex = glob ? globRegex(glob) : undefined
      const matched = files.filter(
        (file) =>
          !regex ||
          regex.test(glob?.includes("/") ? file : path.posix.basename(file)),
      )
      if (matched.length === 0) {
        empty = true
      }
      return matched.map(shellQuote).join(" ")
    })
  return empty ? undefined : filled
}

/**
 * The config's `ready` section, with `{base}` the merge base and `{files}`
 * the changed files that still exist (committed, uncommitted, untracked).
 */
export function readyCommands(
  config: Record<string, unknown> | undefined,
  mergeBase: string,
  files: string[] = [],
): ReadyCommands {
  const section =
    config?.ready && typeof config.ready === "object"
      ? (config.ready as Record<string, unknown>)
      : {}
  const dropped: string[] = []
  const fill = (command: string): string | undefined => {
    const filled = fillCommand(command, mergeBase, files)
    if (filled === undefined) {
      dropped.push(command)
    }
    return filled
  }
  const list = (value: unknown): string[] =>
    Array.isArray(value)
      ? value
          .filter((item): item is string => typeof item === "string")
          .flatMap((item) => fill(item) ?? [])
      : []
  const fix = list(section.fix)
  const checks = list(section.checks)
  const template = typeof section.tests === "string" ? section.tests : undefined
  const tests = template === undefined ? undefined : fill(template)
  return {
    configured: fix.length + checks.length > 0 || template !== undefined,
    fix,
    checks,
    ...(tests !== undefined ? { tests } : {}),
    ...(dropped.length > 0 ? { dropped } : {}),
  }
}

/** Who creates a schema change's database migration, for ready and audit. */
export type MigrationSettings = {
  /** `unset` leaves it to the repo's agent instructions, else `ask`. */
  policy: "ask" | "create" | "unset"
  /** The config's command that generates one. */
  command?: string
}

/** The config's `ready.migrations` and `ready.migrationCommand`. */
export function migrationSettings(
  config: Record<string, unknown> | undefined,
): MigrationSettings {
  const section =
    config?.ready && typeof config.ready === "object"
      ? (config.ready as Record<string, unknown>)
      : {}
  const { migrations, migrationCommand } = section
  return {
    policy:
      migrations === "ask" || migrations === "create" ? migrations : "unset",
    ...(typeof migrationCommand === "string"
      ? { command: migrationCommand }
      : {}),
  }
}

/** Ready's CI settings from the config: the pass timeout, the pass cap, the checks that must report. */
export type CiSettings = {
  timeoutSeconds: number
  maxPasses?: number
  requiredChecks: string[]
  /** Seconds the set of checks and their states must hold still before it counts as settled. */
  settleGraceSeconds: number
  /** An empty check set never passes: it waits until one reports, or the timeout. */
  requireChecks: boolean
  /** Check name patterns that only report others' results, so they're never fixed themselves. */
  rollupChecks: string[]
  /** The repo has no CI config, so an empty check set reads as no CI after one poll. */
  noCiConfig?: boolean
  /**
   * What a CI fix push reruns locally first: `failed`, only the checks for
   * the failures it fixes; unset, every fix and check command.
   */
  fixPushChecks?: "failed"
}

export function ciSettings(
  config: Record<string, unknown> | undefined,
): CiSettings {
  const section =
    config?.ready && typeof config.ready === "object"
      ? (config.ready as Record<string, unknown>)
      : {}
  const positive = (value: unknown): number | undefined =>
    typeof value === "number" && Number.isFinite(value) && value > 0
      ? value
      : undefined
  const minutes = positive(section.ciTimeout)
  const maxPasses = positive(section.maxPasses)
  return {
    timeoutSeconds:
      minutes === undefined ? DEFAULT_TIMEOUT : Math.round(minutes * 60),
    ...(maxPasses !== undefined ? { maxPasses: Math.floor(maxPasses) } : {}),
    requiredChecks: stringList(section.requiredChecks),
    settleGraceSeconds: positive(section.settleGrace) ?? 0,
    requireChecks: section.requireChecks === true,
    rollupChecks: stringList(section.rollupChecks),
    ...(section.fixPushChecks === "failed"
      ? { fixPushChecks: "failed" as const }
      : {}),
  }
}

/** The config's CI settings, read from the repo this runs in (none outside one). */
function configuredCi(): CiSettings {
  let config: Record<string, unknown> | undefined
  let root: string | undefined
  try {
    root = repoRoot()
    config = loadConfig(root).config
  } catch {
    config = undefined
  }
  const settings = ciSettings(config)
  return root !== undefined && !hasCiConfig(root)
    ? { ...settings, noCiConfig: true }
    : settings
}

/** The steps ready can skip, in the order it reaches them. */
export const READY_STEPS = [
  "cleanup",
  "tests",
  "fix",
  "checks",
  "ci",
  "reviews",
] as const

export type ReadyStep = (typeof READY_STEPS)[number]

/** Shorthand for every local step, and for every step. */
const STEP_GROUPS: Record<string, ReadyStep[]> = {
  local: ["cleanup", "tests", "fix", "checks"],
  all: [...READY_STEPS],
}

export type ReadySkips = {
  /** The steps this run skips: the config's, plus the run's own. */
  skip: ReadyStep[]
  /** CI check name patterns this run neither waits on nor fixes. */
  ignoreChecks: string[]
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : []
}

/**
 * The config's `ready.skip` and `ready.ignoreChecks`, with the run's own
 * `--skip` and `--ignore-check` added. A step it doesn't know is an error, so
 * a typo can't quietly run the step it meant to skip.
 */
export function readySkips(
  config: Record<string, unknown> | undefined,
  run: { skip?: string[]; ignoreChecks?: string[] } = {},
): ReadySkips {
  const section =
    config?.ready && typeof config.ready === "object"
      ? (config.ready as Record<string, unknown>)
      : {}
  const named = [...stringList(section.skip), ...(run.skip ?? [])]
    .flatMap((item) => item.split(","))
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
  const steps = new Set<ReadyStep>()
  for (const name of named) {
    const group = STEP_GROUPS[name]
    if (group) {
      for (const step of group) {
        steps.add(step)
      }
    } else if ((READY_STEPS as readonly string[]).includes(name)) {
      steps.add(name as ReadyStep)
    } else {
      throw new UsageError(
        `ready can't skip \`${name}\`: it skips ${READY_STEPS.join(", ")}, local (the first four), or all`,
      )
    }
  }
  return {
    skip: READY_STEPS.filter((step) => steps.has(step)),
    ignoreChecks: [
      ...new Set([
        ...stringList(section.ignoreChecks),
        ...(run.ignoreChecks ?? []),
      ]),
    ],
  }
}

/** Where `plan` diffs from: the ref it chose, and HEAD's merge base with it. */
export type ResolvedBase = { baseRef: string; mergeBase: string }

/**
 * The ref the branch's scope is measured from. The repo's base branch (the
 * trunk) is always `origin/<base>`, so a stale local copy doesn't widen the
 * diff. A stacked parent may be newer locally (unpushed) or on origin
 * (restacked elsewhere), so of the two it takes the one whose merge base is
 * closer to HEAD.
 */
export function resolveBase(
  base: string,
  trunk: boolean,
  cwd?: string,
): ResolvedBase {
  const remote = `origin/${base}`
  const candidates = trunk ? [remote] : [remote, base]
  const found: (ResolvedBase & { distance: number })[] = []
  for (const ref of candidates) {
    const full = ref === remote ? `refs/remotes/${remote}` : ref
    if (!refExists(`${full}^{commit}`, cwd)) {
      continue
    }
    const mergeBase = git(["merge-base", ref, "HEAD"], cwd)
    if (!mergeBase) {
      continue
    }
    const count = git(["rev-list", "--count", `${mergeBase}..HEAD`], cwd)
    found.push({
      baseRef: ref,
      mergeBase,
      distance: count === undefined ? Number.POSITIVE_INFINITY : Number(count),
    })
  }
  // Ties keep origin's, listed first.
  const closest = found.sort((a, b) => a.distance - b.distance)[0]
  if (closest) {
    return { baseRef: closest.baseRef, mergeBase: closest.mergeBase }
  }
  throw new UsageError(
    trunk
      ? `HEAD has no merge base with ${remote}`
      : `no branch or ref \`${base}\` with a merge base with HEAD (fetch it first?)`,
  )
}

/** The config's `repo.baseBranch`: the trunk every stack sits on. */
function trunkOf(config: Record<string, unknown> | undefined): unknown {
  const repo = config?.repo
  return repo && typeof repo === "object"
    ? (repo as Record<string, unknown>).baseBranch
    : undefined
}

/** The repo-relative paths in `file`, one per line. */
function readFileList(file: string): string[] {
  let text: string
  try {
    text = fs.readFileSync(file, "utf8")
  } catch (error) {
    throw new UsageError(
      `can't read ${file}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
}

function plan(args: string[]): void {
  const { values: skip, rest: afterSkip } = takeRepeated(args, "skip")
  const { values: ignoreChecks, rest } = takeRepeated(afterSkip, "ignore-check")
  const flags = parseFlags(rest)
  const base = requiredFlag(flags, "base")
  const root = requireGitPath("--show-toplevel")
  // Read first, so a step it can't skip stops the plan before the fetch.
  const config = loadConfig(root).config
  readySkips(config, { skip, ignoreChecks })
  const ci = ciSettings(config)
  // A stacked parent may exist only locally, so a failed fetch of one isn't
  // fatal; the trunk is always on origin, so scoping against a stale copy of
  // it would widen the diff with work that's already merged.
  const trunk = base === trunkOf(config)
  const fetch = run("git", ["fetch", "--quiet", "origin", base])
  const fetched = fetch.status === 0
  if (!fetched && trunk) {
    throw new UsageError(
      `couldn't fetch ${base} from origin, so ready can't scope the branch against its latest: ${(fetch.stderr || fetch.stdout).trim() || "git fetch failed"}`,
    )
  }
  const { baseRef, mergeBase } = resolveBase(base, trunk)
  const committed = lines(git(["diff", "--name-only", mergeBase, "HEAD"]))
  const uncommitted = lines(git(["diff", "--name-only", "HEAD"]))
  const untracked = lines(git(["ls-files", "--others", "--exclude-standard"]))
  const changed = [
    ...new Set([...committed, ...uncommitted, ...untracked]),
  ].sort()
  const listed = flags.get("files")
  const scoped = listed === undefined ? changed : readFileList(listed)
  const logDir = path.join(stateDir("ready"), "logs")
  fs.mkdirSync(logDir, { recursive: true })
  printJson({
    branch: currentBranch(),
    baseRef,
    fetched,
    mergeBase,
    ahead: Number(git(["rev-list", "--count", `${baseRef}..HEAD`]) ?? 0),
    dirty: uncommitted.length + untracked.length > 0,
    changed,
    committed: committed.length,
    uncommitted: uncommitted.length,
    untracked: untracked.length,
    packages: touchedPackages(root, scoped),
    instructions: instructionFiles(root, scoped),
    commands: readyCommands(
      config,
      mergeBase,
      scoped.filter((file) => fs.existsSync(path.join(root, file))),
    ),
    migrations: migrationSettings(config),
    ...readySkips(config, { skip, ignoreChecks }),
    ci: {
      timeoutMinutes: Math.round(ci.timeoutSeconds / 60),
      ...(ci.maxPasses !== undefined ? { maxPasses: ci.maxPasses } : {}),
      requiredChecks: ci.requiredChecks,
      ...(ci.settleGraceSeconds > 0
        ? { settleGraceSeconds: ci.settleGraceSeconds }
        : {}),
      ...(ci.requireChecks ? { requireChecks: true } : {}),
      ...(ci.rollupChecks.length > 0 ? { rollupChecks: ci.rollupChecks } : {}),
      ...(ci.fixPushChecks ? { fixPushChecks: ci.fixPushChecks } : {}),
      ...(hasCiConfig(root) ? {} : { noCiConfig: true }),
    },
    logDir,
  })
}

// --- CI passes ---------------------------------------------------------------

/** One pushed commit's CI run, as ready has seen it. */
export type Pass = {
  sha: string
  startedAt: string
  /** Checks the push meant to fix, which failing again means the fix didn't work. */
  fixed: string[]
  /** Failures already reported, so each is reported new only once. */
  seen: string[]
  /** The failures once every check settled. */
  settled?: string[]
  /** The first pass of a ready run (`ci start --first`), so a pass cap counts from it. */
  first?: boolean
  /** Every check and its state at the last record where none was pending, to tell a set that's still changing. */
  signature?: string
  /** When `signature` was first seen, for `ready.settleGrace`. */
  stableSince?: string
}

/** The last time ready ran on the branch (`mark`), so finish can tell a branch ready never saw. */
export type ReadyRun = { mode: string; sha: string; at: string }

export type ReadyState = { passes: Pass[]; run?: ReadyRun }

export type CiReport = {
  sha: string
  /** 1 for the first pushed commit this branch's ready waited on. */
  pass: number
  elapsedSeconds: number
  timeoutSeconds: number
  /** Every check reached pass, fail, skipping, or cancelled. */
  settled: boolean
  /** Not settled, and the pass has waited its timeout. */
  timedOut: boolean
  /** Settled, with at least one check and every one passing or skipping. */
  green: boolean
  /** No check reported within the grace period: the repo runs none here. */
  noChecks: boolean
  counts: Record<CheckState, number>
  pending: string[]
  failures: Check[]
  /** Failures not reported by an earlier record of this pass. */
  newFailures: Check[]
  /** Failures of checks the push meant to fix. */
  stalled: string[]
  /** Checks left out by an ignore pattern: not waited on, never failures. */
  ignored: string[]
  /** With `requiredOnly`, checks the base doesn't require: not waited on, never failures. */
  optional: string[]
  /** Required check patterns no check has matched yet: pending until one reports. */
  missing: string[]
  /** Every check has reported, but the set hasn't held still for `ready.settleGrace` yet. */
  settling: boolean
  /** With `ready.requireChecks`, nothing it waits on has reported, so the pass stays open. */
  awaitingChecks: boolean
  /** Failures of rollup checks (`ready.rollupChecks`): they only report others, so they're never fixed themselves. */
  rollupFailures: string[]
  /** The previous pass of this run settled with failures, and every one of them failed again: nothing went green. */
  noProgress: boolean
}

/** What a record holds out for, past the timeout and the checks' own states. */
export type RecordOptions = {
  /** Seconds the set of checks must hold still once none is pending (default 0). */
  settleGrace?: number
  /** Never take an empty check set as no CI: wait until one reports. */
  requireChecks?: boolean
  /** Check name patterns that only report others' results. */
  rollups?: string[]
  /** Seconds an empty check set waits before it reads as no CI (default NO_CHECKS_GRACE). */
  noChecksGrace?: number
}

/** A check name pattern, where `*` is any run of characters, case aside. */
export function matchesCheck(name: string, pattern: string): boolean {
  const source = pattern
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*")
  return new RegExp(`^${source}$`, "i").test(name)
}

/** Start (or restart) the pass for a pushed commit. */
export function startPass(
  state: ReadyState,
  sha: string,
  fixed: string[],
  now: Date,
  first = false,
): ReadyState {
  const passes = [...state.passes]
  const last = passes.at(-1)
  const pass: Pass = {
    sha,
    startedAt: now.toISOString(),
    fixed: last?.sha === sha ? [...new Set([...last.fixed, ...fixed])] : fixed,
    seen: [],
    ...(first || (last?.sha === sha && last.first) ? { first: true } : {}),
  }
  if (last?.sha === sha) {
    passes[passes.length - 1] = pass
  } else {
    passes.push(pass)
  }
  return {
    passes: passes.slice(-KEPT_PASSES),
    ...(state.run ? { run: state.run } : {}),
  }
}

/** Record that a ready run started on the branch, at its head. */
export function markRun(
  state: ReadyState,
  mode: string,
  sha: string,
  now: Date,
): ReadyState {
  return { ...state, run: { mode, sha, at: now.toISOString() } }
}

/** Whether ready has run on the branch, and its last run. */
export function lastRun(
  state: ReadyState,
): { ran: boolean } & Partial<ReadyRun> {
  return state.run ? { ran: true, ...state.run } : { ran: false }
}

/** The last pass's number within its ready run: from the last `first` pass, else the branch's first kept one. */
export function runPass(state: ReadyState): number {
  let index = state.passes.length - 1
  while (index > 0 && !state.passes[index]?.first) {
    index--
  }
  return state.passes.length - index
}

function isFailure(check: Check): boolean {
  return check.state === "fail" || check.state === "cancelled"
}

/** Fold a snapshot of a commit's checks into its pass, and say where it stands. */
export function recordChecks(
  state: ReadyState,
  sha: string,
  all: Check[],
  now: Date,
  timeoutSeconds = DEFAULT_TIMEOUT,
  ignore: string[] = [],
  /** Wait only on checks the base requires, when the checks say which. */
  requiredOnly = false,
  /** Check name patterns that must report: each counts as pending until one does. */
  require: string[] = [],
  options: RecordOptions = {},
): { state: ReadyState; report: CiReport } {
  const ignored = all.filter((check) =>
    ignore.some((pattern) => matchesCheck(check.name, pattern)),
  )
  const kept = all.filter((check) => !ignored.includes(check))
  const named = (check: Check) =>
    require.some((pattern) => matchesCheck(check.name, pattern))
  // A host that couldn't say which checks are required leaves them all in.
  const optional =
    requiredOnly && kept.some((check) => check.required !== undefined)
      ? kept.filter((check) => check.required !== true && !named(check))
      : []
  // A required check that hasn't reported yet is pending, so a quick check
  // settling first can't read as the whole run.
  const missing = require.filter(
    (pattern) => !all.some((check) => matchesCheck(check.name, pattern)),
  )
  const checks = [
    ...kept.filter((check) => !optional.includes(check)),
    ...missing.map((name): Check => ({ name, state: "pending" })),
  ]
  let next = state
  if (next.passes.at(-1)?.sha !== sha) {
    next = startPass(next, sha, [], now)
  }
  const passes = [...next.passes]
  const index = passes.length - 1
  const pass = { ...passes[index] }
  const elapsedSeconds = Math.max(
    0,
    Math.round((now.getTime() - Date.parse(pass.startedAt)) / 1000),
  )
  const pending = checks.filter((check) => check.state === "pending")
  // Every check reported is ignored or optional: nothing left to wait for.
  // With requireChecks, an empty set never passes: it waits for one to report.
  const noChecks =
    !options.requireChecks &&
    checks.length === 0 &&
    (ignored.length + optional.length > 0 ||
      elapsedSeconds >=
        Math.min(options.noChecksGrace ?? NO_CHECKS_GRACE, timeoutSeconds))
  const awaitingChecks = checks.length === 0 && options.requireChecks === true
  const terminal = checks.length > 0 && pending.length === 0
  // A check that registers late changes the set: it settles only once the
  // set has held still for the grace period.
  let stable = terminal
  if (terminal) {
    const signature = checks
      .map((check) => `${check.name}:${check.state}`)
      .sort()
      .join("\n")
    if (signature !== pass.signature || !pass.stableSince) {
      pass.signature = signature
      pass.stableSince = now.toISOString()
    }
    const held = (now.getTime() - Date.parse(pass.stableSince)) / 1000
    stable = held >= (options.settleGrace ?? 0)
  } else {
    delete pass.signature
    delete pass.stableSince
  }
  const settled = noChecks || stable
  const failures = checks.filter(isFailure)
  const newFailures = failures.filter(
    (check) => !pass.seen.includes(check.name),
  )
  pass.seen = [
    ...new Set([...pass.seen, ...failures.map((check) => check.name)]),
  ]
  if (settled) {
    pass.settled = failures.map((check) => check.name)
  }
  passes[index] = pass
  // Two passes of one run in a row settled with failures, and nothing that
  // failed before went green: another fix push won't help.
  const before = pass.first ? undefined : passes[index - 1]?.settled
  const noProgress =
    settled &&
    failures.length > 0 &&
    before !== undefined &&
    before.length > 0 &&
    before.every((name) => pass.settled?.includes(name))
  const counts = Object.fromEntries(
    CHECK_STATES.map((s) => [
      s,
      checks.filter((check) => check.state === s).length,
    ]),
  ) as Record<CheckState, number>
  return {
    state: { ...next, passes },
    report: {
      sha,
      pass: index + 1,
      elapsedSeconds,
      timeoutSeconds,
      settled,
      timedOut: !settled && elapsedSeconds >= timeoutSeconds,
      green: settled && !noChecks && failures.length === 0,
      noChecks,
      counts,
      pending: pending.map((check) => check.name),
      failures,
      newFailures,
      stalled: failures
        .map((check) => check.name)
        .filter((name) => pass.fixed.includes(name)),
      ignored: ignored.map((check) => check.name),
      optional: optional.map((check) => check.name),
      missing,
      settling: terminal && !stable,
      awaitingChecks,
      rollupFailures: failures
        .map((check) => check.name)
        .filter((name) =>
          (options.rollups ?? []).some((pattern) =>
            matchesCheck(name, pattern),
          ),
        ),
      noProgress,
    },
  }
}

/** A `checks` op's output: `{"checks": [...]}`, or the bare list. */
export function parseChecks(text: string): Check[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new UsageError("the checks aren't JSON")
  }
  const list = Array.isArray(parsed)
    ? parsed
    : (parsed as { checks?: unknown } | null)?.checks
  if (!Array.isArray(list)) {
    throw new UsageError('expected {"checks": [...]}')
  }
  return list.map((item, i) => {
    const check = item as Partial<Check>
    if (
      typeof check.name !== "string" ||
      !CHECK_STATES.includes(check.state as CheckState)
    ) {
      throw new UsageError(
        `check ${i} needs a \`name\` and a \`state\` (${CHECK_STATES.join(", ")})`,
      )
    }
    return {
      name: check.name,
      state: check.state as CheckState,
      ...(typeof check.link === "string" ? { link: check.link } : {}),
      ...(check.log !== undefined && check.log !== null
        ? { log: String(check.log) }
        : {}),
      ...(typeof check.required === "boolean"
        ? { required: check.required }
        : {}),
      ...(check.codeScanning === true ? { codeScanning: true } : {}),
    }
  })
}

function readState(dir: string, branch: string): ReadyState {
  const stored = readBranchState<ReadyState>(dir, branch)
  const run = stored?.run
  return {
    passes: Array.isArray(stored?.passes) ? stored.passes : [],
    ...(run && typeof run.sha === "string" ? { run } : {}),
  }
}

export function numberFlag(
  flags: Map<string, string>,
  name: string,
  fallback: number,
): number {
  const value = flags.get(name)
  if (value === undefined) {
    return fallback
  }
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) {
    throw new UsageError(`--${name} takes a number of seconds`)
  }
  return n
}

/** A flag that may repeat (`--fixed`), so it's taken out before the other flags are parsed. */
function takeRepeated(
  args: string[],
  name: string,
): { values: string[]; rest: string[] } {
  const values: string[] = []
  const rest: string[] = []
  for (let i = 0; i < args.length; i++) {
    if (args[i] === `--${name}` && args[i + 1] !== undefined) {
      values.push(args[++i])
    } else {
      rest.push(args[i])
    }
  }
  return { values, rest }
}

function ciStart(args: string[]): void {
  const { values: fixed, rest: afterFixed } = takeRepeated(args, "fixed")
  const { on: first, rest } = takeSwitch(afterFixed, "first")
  const flags = parseFlags(rest)
  const sha = requiredFlag(flags, "sha")
  const ci = configuredCi()
  const dir = stateDir("ready", { shared: true })
  const branch = currentBranch()
  const state = startPass(readState(dir, branch), sha, fixed, new Date(), first)
  writeBranchState(dir, branch, state)
  const pass = state.passes.at(-1) as Pass
  const inRun = runPass(state)
  printJson({
    sha,
    pass: state.passes.length,
    runPass: inRun,
    fixed: pass.fixed,
    startedAt: pass.startedAt,
    timeoutMinutes: Math.round(ci.timeoutSeconds / 60),
    ...(ci.maxPasses !== undefined
      ? { maxPasses: ci.maxPasses, capped: inRun >= ci.maxPasses }
      : {}),
  })
}

function mark(args: string[]): void {
  const flags = parseFlags(args)
  const mode = requiredFlag(flags, "mode")
  const sha = git(["rev-parse", "HEAD"])
  if (!sha) {
    throw new UsageError("mark needs a commit: HEAD doesn't resolve")
  }
  const dir = stateDir("ready", { shared: true })
  const branch = currentBranch()
  const state = markRun(readState(dir, branch), mode, sha, new Date())
  writeBranchState(dir, branch, state)
  printJson(lastRun(state))
}

function last(): void {
  printJson(
    lastRun(readState(stateDir("ready", { shared: true }), currentBranch())),
  )
}

/** `--required-only` takes no value, so it comes out before the flags are parsed. */
function takeSwitch(args: string[], name: string) {
  return {
    on: args.includes(`--${name}`),
    rest: args.filter((a) => a !== `--${name}`),
  }
}

async function ciRecord(args: string[]): Promise<void> {
  const { values: ignore, rest: afterIgnore } = takeRepeated(
    args,
    "ignore-check",
  )
  const { values: require, rest: afterRequire } = takeRepeated(
    afterIgnore,
    "require-check",
  )
  const { on: requiredOnly, rest } = takeSwitch(afterRequire, "required-only")
  const flags = parseFlags(rest)
  const sha = requiredFlag(flags, "sha")
  const ci = configuredCi()
  const file = flags.get("file")
  const checks = parseChecks(
    file ? JSON.stringify(readJson(file)) : await readStdin(),
  )
  const dir = stateDir("ready", { shared: true })
  const branch = currentBranch()
  const { state, report } = recordChecks(
    readState(dir, branch),
    sha,
    checks,
    new Date(),
    numberFlag(flags, "timeout", ci.timeoutSeconds),
    ignore,
    requiredOnly,
    [...new Set([...ci.requiredChecks, ...require])],
    recordOptions(ci),
  )
  writeBranchState(dir, branch, state)
  printJson(report)
}

/** The record options the config's CI settings give. */
export function recordOptions(ci: CiSettings): RecordOptions {
  return {
    settleGrace: ci.settleGraceSeconds,
    requireChecks: ci.requireChecks,
    rollups: ci.rollupChecks,
    ...(ci.noCiConfig ? { noChecksGrace: NO_CI_CONFIG_GRACE } : {}),
  }
}

function minutes(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return m > 0 ? `${m}m${String(s).padStart(2, "0")}s` : `${s}s`
}

/** One line of progress for stderr. */
export function progressLine(report: CiReport): string {
  const total = Object.values(report.counts).reduce((a, b) => a + b, 0)
  const waiting =
    report.pending.length > 0
      ? `, ${report.pending.length} pending (${report.pending.slice(0, 5).join(", ")}${report.pending.length > 5 ? ", …" : ""})`
      : ""
  const ignored =
    report.ignored.length > 0 ? `, ${report.ignored.length} ignored` : ""
  const optional =
    report.optional.length > 0 ? `, ${report.optional.length} not required` : ""
  const missing =
    (report.missing ?? []).length > 0
      ? `, waiting for ${report.missing.join(", ")} to report`
      : ""
  const settling = report.settling
    ? ", all reported, waiting for the set to hold still"
    : ""
  const awaiting = report.awaitingChecks
    ? ", waiting for a check to report (ready.requireChecks)"
    : ""
  return `[ready-ci] pass ${report.pass}, ${minutes(report.elapsedSeconds)} of ${minutes(report.timeoutSeconds)}: ${total} checks, ${report.counts.fail + report.counts.cancelled} failed${waiting}${ignored}${optional}${missing}${settling}${awaiting}`
}

async function ciWait(args: string[]): Promise<void> {
  const { values: ignore, rest: afterIgnore } = takeRepeated(
    args,
    "ignore-check",
  )
  const { values: require, rest: afterRequire } = takeRepeated(
    afterIgnore,
    "require-check",
  )
  const { on: requiredOnly, rest } = takeSwitch(afterRequire, "required-only")
  const flags = parseFlags(rest)
  const sha = requiredFlag(flags, "sha")
  const command = requiredFlag(flags, "command")
  const ci = configuredCi()
  const required = [...new Set([...ci.requiredChecks, ...require])]
  const timeout = numberFlag(flags, "timeout", ci.timeoutSeconds)
  const interval = numberFlag(flags, "interval", DEFAULT_INTERVAL)
  const maxWait = numberFlag(flags, "max-wait", Number.POSITIVE_INFINITY)
  const dir = stateDir("ready", { shared: true })
  const branch = currentBranch()
  const began = Date.now()
  let errors = 0
  for (;;) {
    const result = spawnSync("sh", ["-c", command], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    })
    let checks: Check[] | undefined
    if (result.status === 0) {
      try {
        checks = parseChecks(result.stdout)
      } catch (error) {
        console.error(
          `[ready-ci] ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    } else {
      console.error(
        `[ready-ci] the checks command failed: ${(result.stderr || result.stdout).trim().slice(-500)}`,
      )
    }
    if (!checks) {
      // A blip (rate limit, network) shouldn't end the wait; three in a row should.
      if (++errors >= 3) {
        console.error("[ready-ci] giving up after 3 failed reads in a row")
        process.exitCode = 1
        return
      }
    } else {
      errors = 0
      const { state, report } = recordChecks(
        readState(dir, branch),
        sha,
        checks,
        new Date(),
        timeout,
        ignore,
        requiredOnly,
        required,
        recordOptions(ci),
      )
      writeBranchState(dir, branch, state)
      for (const check of report.newFailures) {
        console.error(
          `[ready-ci] ${check.state === "cancelled" ? "cancelled" : "failed"}: ${check.name}${check.link ? ` (${check.link})` : ""}`,
        )
      }
      console.error(progressLine(report))
      const waitedOut = (Date.now() - began) / 1000 + interval > maxWait
      if (report.settled || report.timedOut || waitedOut) {
        printJson(report)
        return
      }
      // Holding out for the set to stay still: look again once the grace is up.
      if (report.settling) {
        const wait = Math.min(interval, Math.max(1, ci.settleGraceSeconds))
        await new Promise((resolve) => setTimeout(resolve, wait * 1000))
        continue
      }
    }
    await new Promise((resolve) => setTimeout(resolve, interval * 1000))
  }
}

const USAGE = `Usage: ready.ts <subcommand> [flags]

  plan --base <branch> [--files <file>] [--skip <step>[,<step>]]... [--ignore-check <pattern>]...
      What the branch touches against <branch> (fetched from origin first;
      for repo.baseBranch a failed fetch stops it, and it's read as
      origin/<branch>; for a stacked parent, whichever of origin's and the
      local branch has the merge base closer to HEAD):
      the merge base, changed files (committed, uncommitted, untracked), the
      package each belongs to with its check scripts, the agent instruction
      files above them and the path-scoped rule files (.claude/rules,
      .cursor/rules) that match them, the config's ready commands, and a
      log dir. The ready commands have {base} and {files} filled in (a
      command whose {files} matches no changed file is left out, under
      dropped), and tests keeps {tests} for the agent. Also migrations: the
      policy for database migrations (ask, create, or unset) and the command
      that generates one, when the config names it. Also the
      steps to skip (${READY_STEPS.join(", ")}, local for the first four, or
      all), the CI checks to ignore (the config's, plus these flags'), and
      ci: the pass timeout in minutes, the pass cap, and the required checks.
      With --files, the packages, instructions, and ready commands are for the
      repo-relative paths in <file> (one per line) instead of the changed files,
      for a flow whose scope isn't the branch's whole diff.

  instructions --files <file>
      The agent instruction and matching rule files for the repo-relative
      paths in <file> (one per line), as JSON, the same way plan finds them.

  mark --mode <mode>
      Record that a ready run started on this branch, in <mode> (default,
      loop, or draft), at HEAD. Prints what last prints.

  last
      Whether ready has run on this branch: {"ran": false}, or ran: true with
      the last run's mode, sha, and at (when it started). Finish reads it to
      run ready itself on a branch ready never saw.

  ci start --sha <sha> [--fixed <check>]... [--first]
      Start the CI pass for a pushed commit. --fixed names each check the
      push meant to fix, so its failing again reads as stalled. --first
      starts a ready run, so runPass counts from it; with ready.maxPasses
      set, capped is true on the run's last allowed pass.

  ci record --sha <sha> [--file <checks.json>] [--timeout <seconds>] [--ignore-check <pattern>]... [--require-check <pattern>]... [--required-only]
      Fold one snapshot of the commit's checks (the checks op's JSON, from
      the file or stdin) into its pass, and print where it stands: settled,
      timedOut, green, noChecks, counts, pending, failures, newFailures,
      stalled, ignored, and optional. A check whose name matches an
      --ignore-check pattern (\`*\` is any run of characters) isn't waited on
      or failed. With --required-only, neither is a check whose \`required\`
      is false (the checks op was given the base); when no check says, all
      count. A --require-check pattern, or one in ready.requiredChecks, no
      check matches yet counts as a pending check (missing) until one does.
      The timeout defaults to ready.ciTimeout (${DEFAULT_TIMEOUT / 60} minutes).
      From the config too: ready.settleGrace holds a set with nothing pending
      open (settling) until it hasn't changed for that many seconds;
      ready.requireChecks never reads an empty set as no CI (awaitingChecks,
      until the timeout); without it, an empty set reads as no CI (noChecks)
      after ${NO_CHECKS_GRACE / 60} minutes, or ${NO_CI_CONFIG_GRACE} seconds when the repo has no
      CI config; ready.rollupChecks names the failures that only gather
      others (rollupFailures). noProgress: the run's previous pass settled
      with failures and every one failed again.

  ci wait --sha <sha> --command <cmd> [--interval <s>] [--timeout <s>] [--max-wait <s>] [--ignore-check <pattern>]... [--require-check <pattern>]... [--required-only]
      Run <cmd> (it prints the checks op's JSON) every --interval seconds
      (${DEFAULT_INTERVAL}), recording each, until the pass settles or has waited --timeout
      seconds (${DEFAULT_TIMEOUT}) since \`ci start\`; --max-wait returns sooner, for a
      host that limits how long a command runs. Progress and each new failure
      go to stderr; the last record's report to stdout. --ignore-check,
      --require-check, and --required-only as for record.

A pass's state, and the last run's mark, are kept per branch in the repo's git common dir.`

/** The instruction and rule files for a list of changed files, for a flow with its own diff. */
function instructions(args: string[]): void {
  const flags = parseFlags(args)
  const listed = readFileList(requiredFlag(flags, "files"))
  printJson({ instructions: instructionFiles(repoRoot(), listed) })
}

export async function main(argv: string[]): Promise<void> {
  const [command, sub, ...rest] = argv
  try {
    if (command === "instructions") {
      instructions([sub, ...rest].filter((a) => a !== undefined))
    } else if (command === "plan") {
      plan([sub, ...rest].filter((a) => a !== undefined))
    } else if (command === "mark") {
      mark([sub, ...rest].filter((a) => a !== undefined))
    } else if (command === "last") {
      last()
    } else if (command === "ci" && sub === "start") {
      ciStart(rest)
    } else if (command === "ci" && sub === "record") {
      await ciRecord(rest)
    } else if (command === "ci" && sub === "wait") {
      await ciWait(rest)
    } else {
      console.log(USAGE)
      process.exitCode = !command || command === "help" ? 0 : 1
    }
  } catch (error) {
    if (!(error instanceof UsageError)) {
      throw error
    }
    console.error(error.message)
    process.exitCode = USAGE_EXIT
  }
}

if (isMain(import.meta.filename)) {
  runMain(() => main(process.argv.slice(2)))
}
