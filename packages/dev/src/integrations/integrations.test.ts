import { describe, expect, it } from "vitest"
import { CAPABILITIES } from "../config/capabilities.ts"
import {
  machineValues,
  OP_PLACEHOLDER,
  providersOf,
  resolveCapability,
  runningIn,
} from "../config/integrations.ts"
import { parseGithubRemote } from "./github/spec.ts"
import { parseGitlabRemote } from "./gitlab/spec.ts"
import { parseGraphiteConfig } from "./graphite/spec.ts"
import { INTEGRATIONS } from "./index.ts"
import { inferJiraProject, jiraLinkedKeys } from "./jira/spec.ts"
import { inferLinearTeamKey } from "./linear/spec.ts"
import { parseSentryConfig } from "./sentry/spec.ts"

// What flows rely on when they ask for a capability instead of a vendor.
describe("integration registry", () => {
  it("has unique capability ids, each provided by some integration", () => {
    const ids = CAPABILITIES.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) {
      expect(providersOf(id).length, id).toBeGreaterThan(0)
    }
  })

  it("gives each leveled capability unique levels and a default among them", () => {
    for (const capability of CAPABILITIES.filter((c) => c.levels)) {
      const ids = capability.levels?.map((l) => l.id) ?? []
      expect(ids.length, capability.id).toBeGreaterThan(1)
      expect(new Set(ids).size).toBe(ids.length)
      expect(ids).toContain(capability.defaultLevel)
    }
  })

  it.each(INTEGRATIONS.map((s) => [s.path, s] as const))(
    "%s lives under integrations and implements every op it provides",
    (path, spec) => {
      expect(path).toMatch(/^integrations\.[a-z][a-zA-Z0-9]*$/)
      expect(Object.keys(spec.provides).length).toBeGreaterThan(0)
      const required = spec.fields.filter((f) => f.required).map((f) => f.key)
      for (const [id, ops] of Object.entries(spec.provides)) {
        const capability = CAPABILITIES.find((c) => c.id === id)
        expect(capability, `unknown capability ${id}`).toBeDefined()
        expect(Object.keys(ops).sort()).toEqual(
          Object.keys(capability?.ops ?? {}).sort(),
        )
        for (const [op, impl] of Object.entries(ops)) {
          const variants: [string, string][] =
            typeof impl === "string" ? [["any", impl]] : Object.entries(impl)
          expect(
            variants.length,
            `${path} ${op} has no variant`,
          ).toBeGreaterThan(0)
          // An unsupported op says why, and nothing else.
          if (typeof impl !== "string" && "unsupported" in impl) {
            expect(variants.length, `${path} ${op}`).toBe(1)
            expect(impl.unsupported.trim(), `${path} ${op}`).not.toBe("")
            continue
          }
          for (const [kind, how] of variants) {
            // A variant needs its access declared, so it can be probed.
            if (kind !== "any") {
              expect(spec.access, `${path} ${op}.${kind}`).toHaveProperty(kind)
            }
            // Only API variants use the token, and only through {token}.
            if (how.includes("{token}")) {
              expect(kind, `${path} ${op} uses {token}`).toBe("api")
            }
            checkPlaceholders(how)
          }
        }
      }

      function checkPlaceholders(how: string): void {
        for (const [, key, fallback] of how.matchAll(OP_PLACEHOLDER)) {
          if (key === "token") {
            continue
          }
          // Worked out on each machine, never configured (its tests check
          // what it lets through).
          if (spec.machine?.keys.includes(key)) {
            expect(fallback, `${path} {${key}}`).toBeUndefined()
            continue
          }
          const field = spec.fields.find((f) => f.key === key)
          expect(field, `${path} op uses unknown {${key}}`).toBeDefined()
          // Always set, or given a default for when it isn't.
          if (!fallback) {
            expect(required, `${path} op uses optional {${key}}`).toContain(key)
          }
          // Values land in shell commands from a committed file.
          expect(field?.pattern, `${path}.${key} has no pattern`).toBeDefined()
          for (const hostile of SHELL_HOSTILE) {
            expect(field?.pattern?.regex.test(hostile), hostile).toBe(false)
          }
        }
      }
    },
  )

  it.each(INTEGRATIONS.map((s) => [s.path, s] as const))(
    "%s has adapters only for its ops, reached through access it declares",
    (path, spec) => {
      const ops = Object.values(spec.provides).flatMap((o) => Object.keys(o))
      for (const [op, adapter] of Object.entries(spec.adapters ?? {})) {
        expect(ops, `${path} adapter ${op}`).toContain(op)
        if (adapter.needs) {
          expect(spec.access, `${path} adapter ${op}`).toHaveProperty(
            adapter.needs,
          )
        }
      }
    },
  )

  it.each(INTEGRATIONS.map((s) => [s.path, s] as const))(
    "%s declares at least one way to reach it",
    (_path, spec) => {
      expect(Object.keys(spec.access).length).toBeGreaterThan(0)
      if (spec.access.cli?.auth) {
        expect(spec.access.cli.auth[0]).toBe(spec.access.cli.bin)
      }
      for (const name of spec.access.api?.token ?? []) {
        expect(name).toMatch(/^[A-Z][A-Z0-9_]*$/)
      }
    },
  )

  it.each(INTEGRATIONS.map((s) => [s.path, s] as const))(
    "%s opts in only to capabilities it provides, keeping one by default",
    (path, spec) => {
      const provided = Object.keys(spec.provides)
      for (const id of spec.optIn ?? []) {
        expect(provided, `${path} optIn ${id}`).toContain(id)
      }
      expect(provided.some((id) => !spec.optIn?.includes(id))).toBe(true)
    },
  )
})

const SHELL_HOSTILE = [
  "web$(touch x)",
  "web`id`",
  "web;id",
  "web id",
  "web'x",
  'web"x',
  "web|id",
  "web&id",
  "web\nid",
  "web>x",
  "acme/web$(id)",
  "gitlab.acme.dev;id",
]

describe("parseGithubRemote", () => {
  it.each([
    "git@github.com:acme/web.git",
    "https://github.com/acme/web",
    "https://github.com/acme/web.git",
    "ssh://git@github.com/acme/web.git",
  ])("parses %s", (url) => {
    expect(parseGithubRemote(url)).toEqual({ owner: "acme", repo: "web" })
  })

  it("ignores other hosts", () => {
    expect(parseGithubRemote("git@gitlab.com:acme/web.git")).toBeUndefined()
  })
})

describe("parseGitlabRemote", () => {
  it.each([
    ["git@gitlab.com:acme/web.git", { project: "acme/web" }],
    ["https://gitlab.com/acme/platform/web", { project: "acme/platform/web" }],
    [
      "ssh://git@gitlab.acme.dev:2222/acme/web.git",
      { project: "acme/web", host: "gitlab.acme.dev" },
    ],
    // An HTTP port is part of the web host; an SSH one isn't.
    [
      "https://gitlab.acme.dev:8443/g/web",
      { project: "g/web", host: "gitlab.acme.dev:8443" },
    ],
    ["https://GitLab.com/g/web", { project: "g/web" }],
    [
      "https://gitlab.com/acme/platform/web.git/",
      { project: "acme/platform/web" },
    ],
    // An SSH alias hides the real host.
    [
      "git@gitlab-work:group/web.git",
      { project: "group/web", alias: "gitlab-work" },
    ],
  ])("parses %s", (url, expected) => {
    expect(parseGitlabRemote(url)).toEqual(expected)
  })

  it.each([
    "git@github.com:acme/web.git",
    // Userinfo that mentions gitlab isn't the host.
    "https://gitlab-ci-token:abc@github.com/acme/web.git",
    "https://gitlab.com/web",
  ])("ignores %s", (url) => {
    expect(parseGitlabRemote(url)).toBeUndefined()
  })
})

describe("inferJiraProject", () => {
  it("picks the most linked site and project", () => {
    expect(
      inferJiraProject([
        "Fixes https://acme.atlassian.net/browse/SUP-12",
        "See acme.atlassian.net/browse/SUP-13 and acme.atlassian.net/browse/OPS-1",
        "No link here",
      ]),
    ).toEqual({ site: "acme.atlassian.net", projectKey: "SUP", hits: 2 })
    expect(inferJiraProject(["ENG-12 without a link"])).toBeUndefined()
    expect(
      inferJiraProject(["acme.atlassian.net/browse/MY_PROJ-12"])?.projectKey,
    ).toBe("MY_PROJ")
  })
})

describe("parseGraphiteConfig", () => {
  it("reads trunk or the first of trunks", () => {
    expect(parseGraphiteConfig('{"trunk":"main"}')).toBe("main")
    expect(parseGraphiteConfig('{"trunks":[{"name":"dev"}]}')).toBe("dev")
    expect(parseGraphiteConfig("not json")).toBeUndefined()
  })
})

describe("inferLinearTeamKey", () => {
  it("ignores keys the team links to Jira", () => {
    expect(
      inferLinearTeamKey(
        ["SUP-1: a", "SUP-2: b", "SUP-3: c"],
        3,
        jiraLinkedKeys(["acme.atlassian.net/browse/SUP-1"]),
      ),
    ).toBeUndefined()
  })

  it("picks the most common ticket prefix, case-insensitively", () => {
    expect(
      inferLinearTeamKey([
        "ruven/eng-12-fix-login",
        "ENG-13: Fix the thing",
        "ENG-14: Another",
        "OPS-1: Rotate keys",
        "Bump UTF-8 handling",
      ]),
    ).toEqual({ key: "ENG", hits: 3 })
  })

  it("needs enough hits to call it a convention", () => {
    expect(inferLinearTeamKey(["ENG-1 once", "ENG-2 twice"])).toBeUndefined()
  })
})

describe("Linear priorities", () => {
  // Linear reads a priority as a number (1 is urgent), so an agent that reads
  // one has to be told the scale, or it guesses (HVT-4525 started as `high`).
  const linear = INTEGRATIONS.find((s) => s.path === "integrations.linear")
  const ops = linear?.provides.issueTracker as Record<
    string,
    Record<string, string>
  >

  it.each([
    ["getIssue", "mcp"],
    ["getIssue", "api"],
    ["assignedIssues", "api"],
  ])("%s %s says what each priority number means", (op, variant) => {
    expect(ops[op][variant]).toContain(
      "0 for none, 1 urgent, 2 high, 3 medium, 4 low",
    )
  })
})

describe("parseSentryConfig", () => {
  it("reads sentry.properties", () => {
    expect(
      parseSentryConfig(
        "defaults.org=acme\ndefaults.project=web\nauth.token=secret",
      ),
    ).toEqual({ org: "acme", project: "web" })
  })

  it("reads .sentryclirc sections", () => {
    expect(
      parseSentryConfig(
        "[auth]\ntoken=secret\n[defaults]\norg=acme\nproject=web\nurl=https://s.acme.dev",
      ),
    ).toEqual({ org: "acme", project: "web", url: "https://s.acme.dev" })
  })
})

// The same repo set up in two workspace apps acts through the one it's in.
describe("the workspace app this session runs in", () => {
  const config = {
    integrations: {
      superset: {},
      orca: {},
    },
  }
  const ROOT = "/Users/sam/anywhere/web-fix"
  type Inside = "orca" | "superset" | "main" | "none"
  // Answers as the apps' CLIs do (from their source) for a checkout at ROOT:
  // both list a registered repo's main checkout as one of theirs.
  const apps = (inside: Inside) => async (command: string[], cwd: string) => {
    if (command[0] === "orca") {
      const linked = inside === "orca"
      return (linked || inside === "main") && cwd === ROOT
        ? JSON.stringify({
            ok: true,
            result: { worktree: { path: ROOT, isMainWorktree: !linked } },
          })
        : undefined
    }
    return JSON.stringify([
      {
        worktreePath: inside === "superset" || inside === "main" ? ROOT : "/x",
        type: inside === "main" ? "local" : "worktree",
      },
    ])
  }
  const order = async (
    env: Record<string, string>,
    inside: Inside = "none",
  ) => {
    const here = await runningIn(INTEGRATIONS, {
      env,
      root: ROOT,
      run: apps(inside),
    })
    return resolveCapability(
      config,
      "workspaces",
      INTEGRATIONS,
      {},
      {},
      here,
    ).configured.map((r) => [r.integration, r.here ?? false])
  }

  it("comes first, marked here, by the variable its terminals set", async () => {
    expect(await order({ ORCA_WORKTREE_ID: "wt-1" })).toEqual([
      ["orca", true],
      ["superset", false],
    ])
    expect(await order({ SUPERSET_WORKSPACE_ID: "ws-1" })).toEqual([
      ["superset", true],
      ["orca", false],
    ])
  })

  it("trusts the variable over what the other app says", async () => {
    expect(await order({ ORCA_WORKTREE_ID: "wt-1" }, "superset")).toEqual([
      ["orca", true],
      ["superset", false],
    ])
  })

  it("asks the apps when no variable is set, wherever the worktree is", async () => {
    expect((await order({}, "orca"))[0]).toEqual(["orca", true])
    expect((await order({}, "superset"))[0]).toEqual(["superset", true])
  })

  it("claims no app for a main checkout both apps list", async () => {
    expect(await order({}, "main")).toEqual([
      ["superset", false],
      ["orca", false],
    ])
  })

  it("leaves registry order alone outside any app", async () => {
    expect(await order({})).toEqual([
      ["superset", false],
      ["orca", false],
    ])
  })
  it("fills ops with this machine's values, or carries why it can't", () => {
    const [found] = resolveCapability(
      config,
      "workspaces",
      INTEGRATIONS,
      {},
      {},
      new Set(),
      { "integrations.orca": { values: { repo: "id:mine" } } },
    ).configured.filter((r) => r.integration === "orca")
    expect(found.values).toEqual({ repo: "id:mine" })
    expect(found.problem).toBeUndefined()
    expect((found.ops.workspaces as { cli: string }).cli).toContain(
      "--repo id:mine ",
    )

    const [missing] = resolveCapability(
      config,
      "workspaces",
      INTEGRATIONS,
      {},
      {},
      new Set(),
      { "integrations.orca": { problem: "Orca hasn't added this repository" } },
    ).configured.filter((r) => r.integration === "orca")
    expect(missing.problem).toBe("Orca hasn't added this repository")
    expect((missing.ops.workspaces as { cli: string }).cli).toContain(
      "--repo {repo} ",
    )
  })

  it("works out machine values only for configured integrations", async () => {
    const asked: string[] = []
    const got = await machineValues(
      { integrations: { orca: {} } },
      INTEGRATIONS,
      {
        env: {},
        root: ROOT,
        run: async (command) => {
          asked.push(command[0])
          return undefined
        },
      },
    )
    expect(Object.keys(got)).toEqual(["integrations.orca"])
    expect(asked).not.toContain("superset")
  })
})
