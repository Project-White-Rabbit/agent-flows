import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import type { Check } from "../integrations/checks.ts"
import {
  ciSettings,
  DEFAULT_TIMEOUT,
  fillCommand,
  hasCiConfig,
  instructionFiles,
  lastRun,
  markRun,
  matchesCheck,
  migrationSettings,
  NO_CHECKS_GRACE,
  NO_CI_CONFIG_GRACE,
  parseChecks,
  progressLine,
  type ReadyState,
  readyCommands,
  readySkips,
  recordChecks,
  resolveBase,
  runPass,
  startPass,
  touchedPackages,
} from "./ready.ts"

const dirs: string[] = []

function repo(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ready-"))
  dirs.push(root)
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), text)
  }
  return root
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe("touchedPackages", () => {
  it("gives each changed file its nearest package, with its check scripts", () => {
    const root = repo({
      "package.json": JSON.stringify({ scripts: { lint: "biome check" } }),
      "bun.lock": "",
      "apps/web/package.json": JSON.stringify({
        scripts: {
          dev: "next dev",
          test: "vitest run",
          "lint:fix": "biome check --write",
          build: "next build",
          deploy: "vercel deploy",
        },
      }),
      "services/api/pyproject.toml": "[project]\nname = 'api'\n",
    })
    expect(
      touchedPackages(root, [
        "apps/web/src/page.tsx",
        "apps/web/src/page.test.tsx",
        "services/api/app/main.py",
        "README.md",
      ]),
    ).toEqual([
      {
        dir: ".",
        manifest: "package.json",
        run: "bun run",
        scripts: { lint: "biome check" },
        changed: 1,
      },
      {
        dir: "apps/web",
        manifest: "package.json",
        run: "bun run",
        scripts: {
          test: "vitest run",
          "lint:fix": "biome check --write",
          build: "next build",
        },
        changed: 2,
      },
      { dir: "services/api", manifest: "pyproject.toml", changed: 1 },
    ])
  })

  it("finds the package manager from the nearest lockfile, else the manifest", () => {
    const root = repo({
      "a/package.json": JSON.stringify({ scripts: {} }),
      "a/pnpm-lock.yaml": "",
      "b/package.json": JSON.stringify({ packageManager: "yarn@4.1.0" }),
    })
    expect(
      touchedPackages(root, ["a/x.ts", "b/y.ts"]).map((p) => p.run),
    ).toEqual(["pnpm run", "yarn run"])
  })

  it("leaves out files under no package", () => {
    const root = repo({ "docs/guide.md": "" })
    expect(touchedPackages(root, ["docs/guide.md"])).toEqual([])
  })
})

describe("instructionFiles", () => {
  it("lists the root's and every changed file's ancestors', root first", () => {
    const root = repo({
      "AGENTS.md": "",
      "CLAUDE.md": "",
      "apps/web/AGENTS.md": "",
      "apps/api/AGENTS.md": "",
    })
    expect(instructionFiles(root, ["apps/web/src/a.ts"])).toEqual([
      "AGENTS.md",
      "CLAUDE.md",
      "apps/web/AGENTS.md",
    ])
  })
})

describe("readyCommands", () => {
  it("fills {base} into the config's commands", () => {
    expect(
      readyCommands(
        { ready: { fix: ["bun run lint:fix"], checks: ["./check.sh {base}"] } },
        "abc123",
      ),
    ).toEqual({
      configured: true,
      fix: ["bun run lint:fix"],
      checks: ["./check.sh abc123"],
    })
  })

  it("isn't configured without a ready section", () => {
    expect(readyCommands({}, "abc")).toEqual({
      configured: false,
      fix: [],
      checks: [],
    })
  })
})

describe("ready commands' {files} and tests", () => {
  const files = [
    "app/views.py",
    "app/tests/test_views.py",
    "it's.py",
    "README.md",
  ]

  it("fills {files} shell-quoted, and {files:<glob>} with the matching ones", () => {
    expect(fillCommand("black {files:*.py}", "abc", files)).toBe(
      "black app/views.py app/tests/test_views.py 'it'\\''s.py'",
    )
    expect(fillCommand("lint {files:app/**}", "abc", files)).toBe(
      "lint app/views.py app/tests/test_views.py",
    )
    expect(fillCommand("check {files} {base}", "abc", ["a.ts"])).toBe(
      "check a.ts abc",
    )
  })

  it("leaves out a command whose {files} matches nothing, and keeps the tests template", () => {
    expect(
      readyCommands(
        {
          ready: {
            fix: ["black {files:*.py}"],
            checks: ["flake8 {files:*.py}", "./check.sh {base}"],
            tests: "uv run pytest {tests}",
          },
        },
        "abc",
        ["README.md"],
      ),
    ).toEqual({
      configured: true,
      fix: [],
      checks: ["./check.sh abc"],
      tests: "uv run pytest {tests}",
      dropped: ["black {files:*.py}", "flake8 {files:*.py}"],
    })
  })

  it("is configured by a tests command alone", () => {
    expect(
      readyCommands({ ready: { tests: "pytest {tests}" } }, "abc"),
    ).toEqual({
      configured: true,
      fix: [],
      checks: [],
      tests: "pytest {tests}",
    })
  })
})

describe("hasCiConfig", () => {
  it("finds workflows, CI files, and apps that post statuses", () => {
    expect(hasCiConfig(repo({ "README.md": "" }))).toBe(false)
    expect(hasCiConfig(repo({ ".github/workflows/README.md": "" }))).toBe(false)
    expect(hasCiConfig(repo({ ".github/workflows/ci.yml": "" }))).toBe(true)
    expect(hasCiConfig(repo({ ".gitlab-ci.yml": "" }))).toBe(true)
    expect(hasCiConfig(repo({ ".circleci/config.yml": "" }))).toBe(true)
    expect(hasCiConfig(repo({ "vercel.json": "{}" }))).toBe(true)
  })
})

describe("ciSettings", () => {
  it("defaults to the 15-minute pass, no cap, and no required checks", () => {
    expect(ciSettings(undefined)).toEqual({
      timeoutSeconds: DEFAULT_TIMEOUT,
      requiredChecks: [],
      settleGraceSeconds: 0,
      requireChecks: false,
      rollupChecks: [],
    })
  })

  it("reads ciTimeout in minutes, maxPasses, requiredChecks, and the settle rules", () => {
    expect(
      ciSettings({
        ready: {
          ciTimeout: 25,
          maxPasses: 5,
          requiredChecks: ["tests-passed"],
          settleGrace: 20,
          requireChecks: true,
          rollupChecks: ["tests-passed", "ci-required"],
        },
      }),
    ).toEqual({
      timeoutSeconds: 1500,
      maxPasses: 5,
      requiredChecks: ["tests-passed"],
      settleGraceSeconds: 20,
      requireChecks: true,
      rollupChecks: ["tests-passed", "ci-required"],
    })
  })
})

describe("fixPushChecks", () => {
  it("reruns only the failed checks before a fix push when set to failed", () => {
    expect(ciSettings({ ready: { fixPushChecks: "failed" } })).toMatchObject({
      fixPushChecks: "failed",
    })
    expect(ciSettings({ ready: { fixPushChecks: "all" } })).not.toHaveProperty(
      "fixPushChecks",
    )
  })
})

describe("migrationSettings", () => {
  it("gives the config's policy and command, and says when it sets no policy", () => {
    expect(migrationSettings(undefined)).toEqual({ policy: "unset" })
    expect(migrationSettings({ ready: { migrations: "ask" } })).toEqual({
      policy: "ask",
    })
    expect(
      migrationSettings({
        ready: {
          migrations: "create",
          migrationCommand: "bun run db:generate",
        },
      }),
    ).toEqual({ policy: "create", command: "bun run db:generate" })
    // A command alone doesn't let a flow create one.
    expect(
      migrationSettings({ ready: { migrationCommand: "bun run db:generate" } }),
    ).toEqual({ policy: "unset", command: "bun run db:generate" })
  })
})

describe("runPass", () => {
  it("counts a run's passes from its first, across earlier runs on the branch", () => {
    const t = new Date("2026-10-26T12:00:00Z")
    let state = startPass({ passes: [] }, "a", [], t, true)
    state = startPass(state, "b", ["lint"], t)
    expect(runPass(state)).toBe(2)
    state = startPass(state, "c", [], t, true)
    expect(runPass(state)).toBe(1)
    state = startPass(state, "c", ["lint"], t)
    expect(state.passes.at(-1)?.first).toBe(true)
    expect(runPass(state)).toBe(1)
    expect(runPass(startPass({ passes: [] }, "x", [], t))).toBe(1)
  })
})

describe("readySkips", () => {
  it("adds the run's skips and ignores to the config's, in step order", () => {
    expect(
      readySkips(
        { ready: { skip: ["ci"], ignoreChecks: ["Vercel*"] } },
        { skip: ["tests,Fix"], ignoreChecks: ["codecov/*", "Vercel*"] },
      ),
    ).toEqual({
      skip: ["tests", "fix", "ci"],
      ignoreChecks: ["Vercel*", "codecov/*"],
    })
  })

  it("reads local as every local step", () => {
    expect(readySkips({}, { skip: ["local"] }).skip).toEqual([
      "cleanup",
      "tests",
      "fix",
      "checks",
    ])
  })

  it("reads all as every step", () => {
    expect(readySkips({ ready: { skip: ["all"] } }).skip).toEqual([
      "cleanup",
      "tests",
      "fix",
      "checks",
      "ci",
      "reviews",
    ])
  })

  it("skips nothing without a ready section or flags", () => {
    expect(readySkips(undefined)).toEqual({ skip: [], ignoreChecks: [] })
  })

  it("rejects a step it doesn't know, from the config or the run", () => {
    expect(() => readySkips({ ready: { skip: ["lint"] } })).toThrow(
      "ready can't skip `lint`",
    )
    expect(() => readySkips({}, { skip: ["ci,revews"] })).toThrow(
      "ready can't skip `revews`",
    )
  })
})

describe("matchesCheck", () => {
  it("matches the whole name, with * for any run of characters, case aside", () => {
    expect(matchesCheck("Vercel – Preview", "vercel*")).toBe(true)
    expect(matchesCheck("codecov/patch", "codecov/*")).toBe(true)
    expect(matchesCheck("lint", "lint")).toBe(true)
    expect(matchesCheck("lint (node 22)", "lint")).toBe(false)
    expect(matchesCheck("a.b", "a?b")).toBe(false)
  })
})

const start = new Date("2026-10-26T12:00:00Z")
const at = (seconds: number) => new Date(start.getTime() + seconds * 1000)

const check = (name: string, state: Check["state"]): Check => ({ name, state })

describe("recordChecks", () => {
  const started = startPass({ passes: [] }, "sha1", [], start)

  it("holds out for a required check that hasn't reported, then settles once it does", () => {
    const early = recordChecks(
      started,
      "sha1",
      [check("lint", "pass")],
      at(200),
      DEFAULT_TIMEOUT,
      [],
      false,
      ["tests-*"],
    )
    expect(early.report).toMatchObject({
      settled: false,
      green: false,
      noChecks: false,
      pending: ["tests-*"],
      missing: ["tests-*"],
    })
    const none = recordChecks(
      started,
      "sha1",
      [],
      at(400),
      DEFAULT_TIMEOUT,
      [],
      false,
      ["tests-passed"],
    )
    expect(none.report).toMatchObject({ settled: false, noChecks: false })
    const late = recordChecks(
      early.state,
      "sha1",
      [
        check("lint", "pass"),
        { name: "tests-passed", state: "pass", required: false },
      ],
      at(400),
      DEFAULT_TIMEOUT,
      [],
      true,
      ["tests-passed"],
    )
    expect(late.report).toMatchObject({
      settled: true,
      green: true,
      missing: [],
      // Named as required, so kept even where the host says it's optional.
      optional: ["lint"],
    })
  })

  it("isn't settled while a check is pending, and reports each failure new once", () => {
    const first = recordChecks(
      started,
      "sha1",
      [check("lint", "fail"), check("test", "pending")],
      at(30),
    )
    expect(first.report).toMatchObject({
      pass: 1,
      elapsedSeconds: 30,
      settled: false,
      timedOut: false,
      green: false,
      pending: ["test"],
      newFailures: [check("lint", "fail")],
    })
    const second = recordChecks(
      first.state,
      "sha1",
      [check("lint", "fail"), check("test", "pass")],
      at(60),
    )
    expect(second.report).toMatchObject({
      settled: true,
      green: false,
      failures: [check("lint", "fail")],
      newFailures: [],
      counts: { pass: 1, fail: 1, pending: 0, skipping: 0, cancelled: 0 },
    })
    expect(second.state.passes[0].settled).toEqual(["lint"])
  })

  it("is green once every check passes or skips", () => {
    const { report } = recordChecks(
      started,
      "sha1",
      [check("lint", "pass"), check("e2e", "skipping")],
      at(60),
    )
    expect(report).toMatchObject({
      settled: true,
      green: true,
      noChecks: false,
    })
  })

  it("waits only on required checks with requiredOnly, when the checks say which", () => {
    const checks: Check[] = [
      { name: "ci-required", state: "pass", required: true },
      { name: "preview", state: "pending", required: false },
      { name: "lint", state: "fail", required: false },
      { name: "Vercel", state: "pending", required: true },
    ]
    const { report } = recordChecks(
      started,
      "sha1",
      checks,
      at(60),
      undefined,
      ["Vercel*"],
      true,
    )
    expect(report).toMatchObject({
      settled: true,
      green: true,
      optional: ["preview", "lint"],
      ignored: ["Vercel"],
    })
    // With no `required` on any check, every one counts.
    const unknown = recordChecks(
      started,
      "sha1",
      [check("lint", "fail")],
      at(60),
      undefined,
      [],
      true,
    )
    expect(unknown.report).toMatchObject({ optional: [], green: false })
    // Nothing required at all: there's nothing to wait for.
    const none = recordChecks(
      started,
      "sha1",
      [{ name: "lint", state: "pending", required: false }],
      at(5),
      undefined,
      [],
      true,
    )
    expect(none.report).toMatchObject({ settled: true, noChecks: true })
  })

  it("counts a cancelled check as a failure, never green", () => {
    const { report } = recordChecks(
      started,
      "sha1",
      [check("lint", "pass"), check("required", "cancelled")],
      at(60),
    )
    expect(report).toMatchObject({ settled: true, green: false })
    expect(report.failures).toEqual([check("required", "cancelled")])
  })

  it("times out a pass that hasn't settled within its timeout", () => {
    const { report } = recordChecks(
      started,
      "sha1",
      [check("slow", "pending")],
      at(901),
    )
    expect(report).toMatchObject({
      settled: false,
      timedOut: true,
      pending: ["slow"],
    })
  })

  it("waits for checks to show up, then takes it there are none", () => {
    expect(recordChecks(started, "sha1", [], at(30)).report).toMatchObject({
      settled: false,
      noChecks: false,
    })
    expect(
      recordChecks(started, "sha1", [], at(NO_CHECKS_GRACE)).report,
    ).toMatchObject({ settled: true, noChecks: true, green: false })
  })

  it("takes it there's no CI after one poll in a repo with no CI config", () => {
    const options = { noChecksGrace: NO_CI_CONFIG_GRACE }
    const record = (checks: Check[], seconds: number) =>
      recordChecks(
        started,
        "sha1",
        checks,
        at(seconds),
        DEFAULT_TIMEOUT,
        [],
        false,
        [],
        options,
      ).report
    expect(record([], 0)).toMatchObject({ settled: false, noChecks: false })
    expect(record([], NO_CI_CONFIG_GRACE)).toMatchObject({
      settled: true,
      noChecks: true,
      green: false,
    })
    // An outside app's status that shows up still gets waited on.
    expect(
      record([check("Vercel", "pending")], NO_CI_CONFIG_GRACE),
    ).toMatchObject({ settled: false, noChecks: false })
  })

  it("calls a check stalled when the push meant to fix it and it fails again", () => {
    const pushed = startPass(started, "sha2", ["lint"], at(120))
    const { report } = recordChecks(
      pushed,
      "sha2",
      [check("lint", "fail"), check("test", "fail")],
      at(150),
    )
    expect(report.pass).toBe(2)
    expect(report.elapsedSeconds).toBe(30)
    expect(report.stalled).toEqual(["lint"])
  })

  it("neither waits on nor fails a check an ignore pattern matches", () => {
    const { report } = recordChecks(
      started,
      "sha1",
      [
        check("lint", "pass"),
        check("Vercel – Preview", "pending"),
        check("codecov/patch", "fail"),
      ],
      at(60),
      900,
      ["vercel*", "codecov/*"],
    )
    expect(report).toMatchObject({
      settled: true,
      green: true,
      pending: [],
      failures: [],
      ignored: ["Vercel – Preview", "codecov/patch"],
      counts: { pass: 1, fail: 0, pending: 0, skipping: 0, cancelled: 0 },
    })
    expect(progressLine(report)).toContain("1 checks, 0 failed, 2 ignored")
  })

  it("has nothing to wait for when every check is ignored", () => {
    const { report } = recordChecks(
      started,
      "sha1",
      [check("Vercel", "pending")],
      at(5),
      900,
      ["Vercel"],
    )
    expect(report).toMatchObject({
      settled: true,
      noChecks: true,
      green: false,
    })
  })

  it("settles only once the set has held still for the settle grace", () => {
    const grace = { settleGrace: 20 }
    const first = recordChecks(
      started,
      "sha1",
      [check("lint", "pass")],
      at(60),
      DEFAULT_TIMEOUT,
      [],
      false,
      [],
      grace,
    )
    expect(first.report).toMatchObject({ settled: false, settling: true })
    expect(progressLine(first.report)).toContain("waiting for the set to hold")
    // A check registering late resets the clock.
    const late = recordChecks(
      first.state,
      "sha1",
      [check("lint", "pass"), check("ci-required", "fail")],
      at(75),
      DEFAULT_TIMEOUT,
      [],
      false,
      [],
      grace,
    )
    expect(late.report).toMatchObject({ settled: false, settling: true })
    const still = recordChecks(
      late.state,
      "sha1",
      [check("lint", "pass"), check("ci-required", "fail")],
      at(90),
      DEFAULT_TIMEOUT,
      [],
      false,
      [],
      grace,
    )
    expect(still.report.settled).toBe(false)
    const held = recordChecks(
      still.state,
      "sha1",
      [check("ci-required", "fail"), check("lint", "pass")],
      at(95),
      DEFAULT_TIMEOUT,
      [],
      false,
      [],
      grace,
    )
    expect(held.report).toMatchObject({
      settled: true,
      settling: false,
      green: false,
      failures: [check("ci-required", "fail")],
    })
    // A pending check in between starts the clock over.
    const pendingAgain = recordChecks(
      first.state,
      "sha1",
      [check("lint", "pass"), check("e2e", "pending")],
      at(85),
      DEFAULT_TIMEOUT,
      [],
      false,
      [],
      grace,
    )
    expect(pendingAgain.state.passes[0].stableSince).toBeUndefined()
    // No grace: settled at once, as before.
    expect(
      recordChecks(started, "sha1", [check("lint", "pass")], at(60)).report,
    ).toMatchObject({ settled: true, settling: false })
  })

  it("never reads an empty set as no CI with requireChecks", () => {
    const options = { requireChecks: true }
    const empty = recordChecks(
      started,
      "sha1",
      [],
      at(NO_CHECKS_GRACE + 60),
      DEFAULT_TIMEOUT,
      [],
      false,
      [],
      options,
    )
    expect(empty.report).toMatchObject({
      settled: false,
      noChecks: false,
      awaitingChecks: true,
      timedOut: false,
    })
    expect(progressLine(empty.report)).toContain("ready.requireChecks")
    // Every check ignored is empty too.
    const ignored = recordChecks(
      started,
      "sha1",
      [check("Vercel", "pass")],
      at(10),
      DEFAULT_TIMEOUT,
      ["Vercel"],
      false,
      [],
      options,
    )
    expect(ignored.report).toMatchObject({ settled: false, noChecks: false })
    const out = recordChecks(
      started,
      "sha1",
      [],
      at(DEFAULT_TIMEOUT),
      DEFAULT_TIMEOUT,
      [],
      false,
      [],
      options,
    )
    expect(out.report).toMatchObject({
      settled: false,
      timedOut: true,
      green: false,
    })
  })

  it("names failing rollup checks apart, so they aren't fixed themselves", () => {
    const { report } = recordChecks(
      started,
      "sha1",
      [
        check("tests-passed", "fail"),
        check("unit (3)", "fail"),
        check("lint", "pass"),
      ],
      at(60),
      DEFAULT_TIMEOUT,
      [],
      false,
      [],
      { rollups: ["Tests-*"] },
    )
    expect(report.rollupFailures).toEqual(["tests-passed"])
    expect(report.failures.map((c) => c.name)).toEqual([
      "tests-passed",
      "unit (3)",
    ])
  })

  it("sees no progress when a run's next pass fails every check the last one did", () => {
    const run = startPass({ passes: [] }, "a", [], start, true)
    const firstPass = recordChecks(
      run,
      "a",
      [check("lint", "fail"), check("test", "fail")],
      at(60),
    )
    expect(firstPass.report.noProgress).toBe(false)
    // The push fixed review threads only; both checks fail again.
    const again = recordChecks(
      startPass(firstPass.state, "b", [], at(120)),
      "b",
      [check("lint", "fail"), check("test", "fail")],
      at(180),
    )
    expect(again.report).toMatchObject({ noProgress: true, stalled: [] })
    // One went green: progress.
    const better = recordChecks(
      startPass(firstPass.state, "b", [], at(120)),
      "b",
      [check("lint", "pass"), check("test", "fail")],
      at(180),
    )
    expect(better.report.noProgress).toBe(false)
    // A new run's first pass isn't compared with the last run's.
    const fresh = recordChecks(
      startPass(firstPass.state, "c", [], at(120), true),
      "c",
      [check("lint", "fail"), check("test", "fail")],
      at(180),
    )
    expect(fresh.report.noProgress).toBe(false)
  })

  it("starts a pass for a commit it hasn't seen", () => {
    const { state, report } = recordChecks(started, "other", [], at(10))
    expect(report.pass).toBe(2)
    expect(report.elapsedSeconds).toBe(0)
    expect(state.passes.map((p) => p.sha)).toEqual(["sha1", "other"])
  })
})

describe("startPass", () => {
  it("restarts the clock for the same commit, keeping what it meant to fix", () => {
    const state: ReadyState = startPass({ passes: [] }, "sha1", ["lint"], start)
    const again = startPass(state, "sha1", ["test"], at(3600))
    expect(again.passes).toEqual([
      {
        sha: "sha1",
        startedAt: at(3600).toISOString(),
        fixed: ["lint", "test"],
        seen: [],
      },
    ])
  })

  it("keeps the last 20 passes", () => {
    let state: ReadyState = { passes: [] }
    for (let i = 0; i < 25; i++) {
      state = startPass(state, `sha${i}`, [], at(i))
    }
    expect(state.passes).toHaveLength(20)
    expect(state.passes[0].sha).toBe("sha5")
  })
})

describe("markRun and lastRun", () => {
  it("says ready never ran on a branch with no mark", () => {
    expect(lastRun({ passes: [] })).toEqual({ ran: false })
  })

  it("keeps the last run's mark through later CI passes", () => {
    const marked = markRun({ passes: [] }, "loop", "sha1", start)
    expect(lastRun(marked)).toEqual({
      ran: true,
      mode: "loop",
      sha: "sha1",
      at: start.toISOString(),
    })
    const started = startPass(marked, "sha1", [], at(10), true)
    const { state } = recordChecks(started, "sha2", [], at(20))
    expect(lastRun(state)).toMatchObject({ ran: true, sha: "sha1" })
  })
})

describe("parseChecks", () => {
  it("reads the op's object or a bare list", () => {
    const list = [{ name: "lint", state: "fail", link: "https://x", log: 42 }]
    expect(parseChecks(JSON.stringify({ checks: list }))).toEqual([
      { name: "lint", state: "fail", link: "https://x", log: "42" },
    ])
    expect(parseChecks(JSON.stringify(list))).toHaveLength(1)
  })

  it("rejects a state it doesn't know", () => {
    expect(() =>
      parseChecks(JSON.stringify([{ name: "lint", state: "failure" }])),
    ).toThrow(/needs a `name` and a `state`/)
  })

  it("keeps a code-scanning check's mark, so ready reads its alerts", () => {
    expect(
      parseChecks(
        JSON.stringify([
          { name: "CodeQL", state: "fail", codeScanning: true },
          { name: "lint", state: "fail", codeScanning: "yes" },
        ]),
      ),
    ).toEqual([
      { name: "CodeQL", state: "fail", codeScanning: true },
      { name: "lint", state: "fail" },
    ])
  })
})

describe("resolveBase", () => {
  const sh = (cwd: string, ...args: string[]) => {
    const result = spawnSync("git", args, { cwd, encoding: "utf8" })
    if (result.status !== 0) {
      throw new Error(result.stderr)
    }
    return result.stdout.trim()
  }
  const commit = (cwd: string, file: string) => {
    fs.writeFileSync(path.join(cwd, file), file)
    sh(cwd, "add", file)
    sh(cwd, "commit", "-qm", file)
    return sh(cwd, "rev-parse", "HEAD")
  }

  /** A clone of a repo with main and a parent branch, checked out on a child of the parent. */
  function stack(): { origin: string; clone: string } {
    const origin = repo({})
    sh(origin, "init", "-q", "-b", "main")
    sh(origin, "config", "user.email", "t@example.com")
    sh(origin, "config", "user.name", "t")
    commit(origin, "a")
    sh(origin, "checkout", "-qb", "parent")
    commit(origin, "b")
    sh(origin, "checkout", "-q", "main")
    const clone = repo({})
    sh(clone, "clone", "-q", origin, ".")
    sh(clone, "config", "user.email", "t@example.com")
    sh(clone, "config", "user.name", "t")
    return { origin, clone }
  }

  it("reads the trunk only from origin, even with a newer local copy", () => {
    const { clone } = stack()
    const remote = sh(clone, "rev-parse", "origin/main")
    sh(clone, "checkout", "-qb", "work")
    commit(clone, "w")
    sh(clone, "checkout", "-q", "main")
    commit(clone, "local-main")
    sh(clone, "checkout", "-q", "work")
    expect(resolveBase("main", true, clone)).toEqual({
      baseRef: "origin/main",
      mergeBase: remote,
    })
  })

  it("takes the closer of origin's and the local stacked parent", () => {
    const { clone } = stack()
    sh(clone, "checkout", "-qb", "parent", "origin/parent")
    // Unpushed parent work the child sits on: the local parent is closer.
    const local = commit(clone, "c")
    sh(clone, "checkout", "-qb", "child")
    commit(clone, "d")
    expect(resolveBase("parent", false, clone)).toEqual({
      baseRef: "parent",
      mergeBase: local,
    })
  })

  it("takes origin's parent when it's the closer one", () => {
    const { origin, clone } = stack()
    // The parent moved on origin, and the child was rebuilt on it.
    sh(origin, "checkout", "-q", "parent")
    commit(origin, "e")
    sh(clone, "checkout", "-qb", "parent", "origin/parent")
    sh(clone, "fetch", "-q", "origin")
    sh(clone, "checkout", "-qb", "child", "origin/parent")
    commit(clone, "f")
    expect(resolveBase("parent", false, clone)).toEqual({
      baseRef: "origin/parent",
      mergeBase: sh(clone, "rev-parse", "origin/parent"),
    })
  })

  it("names a base it can't find", () => {
    const { clone } = stack()
    expect(() => resolveBase("nope", false, clone)).toThrow(
      /no branch or ref `nope`/,
    )
    expect(() => resolveBase("nope", true, clone)).toThrow(
      /no merge base with origin\/nope/,
    )
  })
})

describe("plan --files", () => {
  const plan = (root: string, ...args: string[]) => {
    const result = spawnSync(
      process.execPath,
      [path.join(import.meta.dirname, "ready.ts"), "plan", ...args],
      { cwd: root, encoding: "utf8" },
    )
    return { ...result, json: () => JSON.parse(result.stdout) }
  }

  it("gives the packages, instructions, and commands of the files listed, not the branch's", () => {
    const root = repo({
      ".agent-flows/config.json": JSON.stringify({
        version: 1,
        repo: { baseBranch: "main" },
        ready: { checks: ["lint {files}"] },
      }),
      "a/package.json": "{}",
      "a/AGENTS.md": "a",
      "a/x.ts": "1\n",
      "b/package.json": "{}",
      "b/AGENTS.md": "b",
      "b/y.ts": "1\n",
    })
    const git = (...args: string[]) => {
      const result = spawnSync("git", args, { cwd: root, encoding: "utf8" })
      expect(result.status, result.stderr).toBe(0)
    }
    git("init", "-q", "-b", "main")
    git("config", "user.email", "t@example.com")
    git("config", "user.name", "T")
    git("add", "-A")
    git("commit", "-q", "-m", "base")
    git("remote", "add", "origin", root)
    git("checkout", "-q", "-b", "feature")
    fs.writeFileSync(path.join(root, "a/x.ts"), "2\n")
    const list = path.join(root, ".git", "files.txt")
    fs.writeFileSync(list, "b/y.ts\n")

    const branch = plan(root, "--base", "main").json()
    expect(branch.packages.map((p: { dir: string }) => p.dir)).toEqual(["a"])
    expect(branch.commands.checks).toEqual(["lint a/x.ts"])

    const listed = plan(root, "--base", "main", "--files", list).json()
    expect(listed.changed).toEqual(["a/x.ts"])
    expect(listed.packages.map((p: { dir: string }) => p.dir)).toEqual(["b"])
    expect(listed.instructions).toEqual(["b/AGENTS.md"])
    expect(listed.commands.checks).toEqual(["lint b/y.ts"])

    const missing = plan(root, "--base", "main", "--files", "nope.txt")
    expect(missing.status).toBe(2)
    expect(missing.stderr).toContain("can't read nope.txt")
  })
})

describe("progressLine", () => {
  it("names the pending checks, five at most", () => {
    const pending = ["a", "b", "c", "d", "e", "f"].map((n) =>
      check(n, "pending"),
    )
    const { report } = recordChecks(
      startPass({ passes: [] }, "sha1", [], start),
      "sha1",
      [check("lint", "fail"), ...pending],
      at(75),
    )
    expect(progressLine(report)).toBe(
      "[ready-ci] pass 1, 1m15s of 15m00s: 7 checks, 1 failed, 6 pending (a, b, c, d, e, …)",
    )
  })
})
