import { execFileSync, spawn, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { QueueOrderKey } from "../config/sections/tickets.ts"
import {
  type Assigned,
  agentPrompt,
  branchFor,
  branchOffPull,
  describePull,
  describeRefresh,
  describeRepository,
  describeReuse,
  describeStart,
  describeTicket,
  describeUntracked,
  earlierTemplates,
  findRepository,
  followsTemplate,
  gitWorktrees,
  isMine,
  issuesOf,
  main,
  namedPaths,
  namesTicket,
  type Pull,
  parsePriorities,
  pickRepository,
  planNames,
  planRename,
  planReuse,
  planSections,
  planStart,
  planUntracked,
  pullState,
  queue,
  type Repository,
  refreshName,
  releaseLock,
  renameBranch,
  slugify,
  type Ticket,
  takeLock,
  teammatePulls,
  untrackedPrompt,
  type Workspace,
  workOff,
  workspaceName,
} from "./work.ts"

const ticket = (overrides: Partial<Ticket> = {}): Ticket => ({
  id: "ENG-12",
  title: "Fix the login redirect",
  url: "https://tracker/ENG-12",
  description: "Users land on a blank page.\n\n- [ ] Fix it",
  stage: "todo",
  priority: "high",
  branchName: "sam/eng-12-fix-the-login-redirect",
  ...overrides,
})

const assigned = (id: string, overrides: Partial<Assigned> = {}): Assigned => ({
  id,
  title: id,
  url: `https://tracker/${id}`,
  priority: "medium",
  ...overrides,
})

describe("planStart", () => {
  it("starts a ticket on the tracker's branch, unprefixed, and moves it", () => {
    const start = planStart(ticket(), [])
    expect(start).toMatchObject({
      action: "start",
      branch: "eng-12-fix-the-login-redirect",
      exact: false,
      section: "High",
      move: true,
    })
    expect(describeStart(start, "/p/ENG-12.md")).toBe(
      'START ENG-12 "Fix the login redirect" name="ENG-12: Fix the login redirect" branch=eng-12-fix-the-login-redirect exact=no section="High" state=move prompt=/p/ENG-12.md',
    )
  })

  it("names the workspace by the configured template", () => {
    expect(workspaceName(ticket())).toBe("ENG-12: Fix the login redirect")
    expect(workspaceName(ticket(), "[{id}] {title}")).toBe(
      "[ENG-12] Fix the login redirect",
    )
    expect(workspaceName(ticket(), "{title}")).toBe("Fix the login redirect")
    expect(workspaceName(ticket(), "{id}")).toBe("ENG-12")
    const ranks = ["Urgent", "P0", "P1", "P2", "Audit"]
    const template = "{priority}/{category}: {title}"
    expect(workspaceName(ticket({ category: "Bug" }), template, ranks)).toBe(
      "P0/Bug: Fix the login redirect",
    )
    expect(workspaceName(ticket(), template, ranks)).toBe(
      "P0: Fix the login redirect",
    )
    expect(
      workspaceName(ticket({ priority: "none", category: "Bug" }), template),
    ).toBe("Bug: Fix the login redirect")
    expect(workspaceName(ticket({ priority: "none" }), template)).toBe(
      "Fix the login redirect",
    )
    expect(
      workspaceName(ticket({ priority: "none" }), "[{priority}] {id} {title}"),
    ).toBe("ENG-12 Fix the login redirect")
    expect(
      workspaceName(
        ticket({ category: "Feature" }),
        "{id:short} {category:4}: {title:16}",
      ),
    ).toBe("12 Feat: Fix the login")
    expect(workspaceName(ticket({ id: "#7" }), "#{id:short} {title}")).toBe(
      "#7 Fix the login redirect",
    )
    expect(workspaceName(ticket(), "{id} {title:3}")).toBe("ENG-12 Fix")
    expect(
      workspaceName(ticket({ title: "Supercalifragilistic" }), "{title:5}"),
    ).toBe("Super")
    expect(workspaceName(ticket(), "{category:3}/{id:short}: {title}")).toBe(
      "12: Fix the login redirect",
    )
    expect(workspaceName(ticket(), "{id} ({category}) {title}")).toBe(
      "ENG-12 Fix the login redirect",
    )
    const due = ticket({ dueDate: "2026-03-07" })
    expect(workspaceName(due, "{id} {due}: {title}")).toBe(
      "ENG-12 2026-03-07: Fix the login redirect",
    )
    expect(workspaceName(due, "{title} [{due:MM/DD}]")).toBe(
      "Fix the login redirect [03/07]",
    )
    expect(workspaceName(due, "{id} ({due:MMM D, YYYY}) {title:3}")).toBe(
      "ENG-12 (Mar 7, 2026) Fix",
    )
    expect(workspaceName(due, "{due:D.M.YY} {id}")).toBe("7.3.26 ENG-12")
    expect(
      workspaceName(
        ticket({ dueDate: "2026-12-25T00:00:00.000Z" }),
        "{id} {due}",
      ),
    ).toBe("ENG-12 2026-12-25")
    expect(workspaceName(ticket(), "{title} [{due:MM/DD}]")).toBe(
      "Fix the login redirect",
    )
    expect(workspaceName(ticket(), "{due:D.M.YY} {id}")).toBe("ENG-12")
    expect(
      workspaceName(ticket({ dueDate: null }), "{id}/{due:MMM D}: {title}"),
    ).toBe("ENG-12: Fix the login redirect")
    expect(
      planStart(ticket(), [], { workspaceName: "{title} ({id})" }),
    ).toMatchObject({ name: "Fix the login redirect (ENG-12)" })
    expect(
      planReuse(ticket(), [], "sam/a", { workspaceName: "{id} {title}" }),
    ).toMatchObject({ name: "ENG-12 Fix the login redirect" })
  })

  it("keeps a branch the ticket already names, exactly", () => {
    expect(
      branchFor(ticket({ description: "> Branch: `sam/login`\n\nBody" })),
    ).toEqual({ branch: "sam/login", exact: true })
    expect(
      branchFor(ticket({ branchName: null, title: "Fix: the login!" })),
    ).toEqual({ branch: "eng-12-fix-the-login", exact: false })
  })

  it("finds a workspace on its branch, or on a branch naming it", () => {
    const workspaces: Workspace[] = [
      { name: "other", branch: "sam/eng-120-other" },
      { name: "login", branch: "amy/ENG-12-login" },
    ]
    expect(planStart(ticket(), workspaces)).toMatchObject({
      action: "exists",
      workspace: { name: "login" },
      addLine: true,
      move: true,
    })
    const anchored = ticket({
      description: "> Branch: `custom`",
      stage: "in progress",
    })
    const start = planStart(anchored, [{ name: "c", branch: "custom" }])
    expect(describeStart(start)).toBe(
      'EXISTS ENG-12 workspace="c" branch=custom branch-line=keep state=keep',
    )
  })

  it("skips closed and missing tickets", () => {
    expect(describeStart(planStart(ticket({ stage: "done" }), []))).toBe(
      "SKIP ENG-12 done",
    )
    expect(describeStart(planStart({ id: "ENG-9", missing: true }, []))).toBe(
      "SKIP ENG-9 not found",
    )
  })

  it("places a workspace by flag, else in its priority's section", () => {
    const current: Workspace[] = [
      { branch: "main", section: "P1", current: true },
    ]
    expect(planStart(ticket(), current)).toMatchObject({ section: "High" })
    expect(planStart(ticket(), current, { section: null })).toMatchObject({
      section: null,
    })
    expect(planStart(ticket(), current, { section: "Bugs" })).toMatchObject({
      section: "Bugs",
    })
    expect(
      planStart(ticket(), current, {
        ranks: ["Urgent", "P0", "P1", "P2", "Audit"],
      }),
    ).toMatchObject({ section: "P0" })
  })

  it("files an issue with no priority only when asked, or the team named that rank", () => {
    const none = ticket({ priority: "none" })
    expect(planStart(none, [])).toMatchObject({ section: null })
    expect(
      planStart(none, [], { ranks: ["Urgent", "P0", "P1", "P2", "Audit"] }),
    ).toMatchObject({ section: "Audit" })
    expect(
      planStart(ticket({ priority: "none" }), [], { byRank: true }),
    ).toMatchObject({ section: "No priority" })
  })

  it("uses the section already there for a priority, however it's written", () => {
    const ranks = ["Urgent", "P0", "P1", "P2", "Audit"]
    const section = (sections: string[], given?: string) => {
      const start = planStart(ticket(), [], { ranks, sections, section: given })
      return start.action === "start" ? start.section : undefined
    }
    for (const same of [
      ...["p0", "P-0", "[P0]", "🔥 P0", "High", "high priority"],
      ...["Priority: P0", "P0 - High", "High (P0)", "P0 / High priority"],
    ]) {
      expect(section(["Bugs", same])).toBe(same)
    }
    for (const other of ["P1", "P00", "High touch", "P0 bugs", "Priority"]) {
      expect(section([other])).toBe("P0")
    }
    expect(section(["High", "🔥 P0", "p0"])).toBe("p0")
    // A name with nothing but an emoji matches only itself.
    expect(section(["🔥"])).toBe("P0")
    expect(section(["🐛 bugs"], "Bugs")).toBe("🐛 bugs")
    expect(section(["High"], "P0")).toBe("P0")
  })

  it("puts a workspace in another repository in its priority's section too", () => {
    const current: Workspace[] = [
      { branch: "main", section: "P1", current: true },
    ]
    expect(
      planStart(ticket(), current, { otherRepository: true }),
    ).toMatchObject({ section: "High" })
    expect(
      planStart(ticket(), current, { otherRepository: true, section: "Bugs" }),
    ).toMatchObject({ section: "Bugs" })
  })
})

describe("workspaceName with parts missing", () => {
  const plain = ticket({ title: "Fix login" })

  it("drops a bracketed part whose placeholders are empty, words and all", () => {
    expect(workspaceName(plain, "{id}: {title} (due {due})")).toBe(
      "ENG-12: Fix login",
    )
    expect(workspaceName(plain, "{id}: {title} [due {due:MMM D}]")).toBe(
      "ENG-12: Fix login",
    )
    expect(workspaceName(plain, "{id} - (due {due}) - {title}")).toBe(
      "ENG-12 - Fix login",
    )
    expect(workspaceName(plain, "(due {due}) {id}: {title}")).toBe(
      "ENG-12: Fix login",
    )
    expect(
      workspaceName(
        ticket({ title: "Fix login", dueDate: "2026-11-30" }),
        "{id}: {title} (due {due:MMM D})",
      ),
    ).toBe("ENG-12: Fix login (due Nov 30)")
  })

  it("keeps a bracketed part with something filled in", () => {
    expect(
      workspaceName(
        ticket({ title: "Fix login", priority: "high" }),
        "{id} ({priority}, {due}) {title}",
      ),
    ).toBe("ENG-12 (High) Fix login")
    expect(workspaceName(plain, "{title} (by {id})")).toBe(
      "Fix login (by ENG-12)",
    )
  })

  it("drops the word or symbol glued to an empty part", () => {
    const issue = ticket({
      id: "HVT-4366",
      title: "Show running Bitfab experiments inside the app",
      priority: "high",
    })
    const ranks = ["P0", "P1", "P2", "P3"]
    for (const template of [
      "{priority} {id:short} @{due:M/D}: {title:40}",
      "{priority} {id:short} due {due:M/D}: {title:40}",
    ]) {
      expect(workspaceName(issue, template, ranks)).toBe(
        "P1 4366: Show running Bitfab experiments inside",
      )
    }
    const due = ticket({ ...issue, dueDate: "2026-11-30" })
    expect(
      workspaceName(due, "{priority} {id:short} @{due:M/D}: {title:40}", ranks),
    ).toBe("P1 4366 @11/30: Show running Bitfab experiments inside")
    expect(
      workspaceName(
        due,
        "{priority} {id:short} due {due:M/D}: {title:40}",
        ranks,
      ),
    ).toBe("P1 4366 due 11/30: Show running Bitfab experiments inside")
    expect(workspaceName(plain, "due {due}: {id} {title}")).toBe(
      "ENG-12 Fix login",
    )
    expect(workspaceName(plain, "{id} - #{category} - {title}")).toBe(
      "ENG-12 - Fix login",
    )
  })

  it("takes dashes and tildes as separators", () => {
    expect(workspaceName(plain, "{id} \u2014 {due}")).toBe("ENG-12")
    expect(workspaceName(plain, "{id} \u2013 {due} \u2013 {title}")).toBe(
      "ENG-12 \u2013 Fix login",
    )
    expect(workspaceName(plain, "{due} ~ {id}")).toBe("ENG-12")
    expect(
      workspaceName(ticket({ title: "Fix it \u2014 now" }), "{title:7}"),
    ).toBe("Fix it")
  })
})

describe("followsTemplate", () => {
  it("matches a name the template gave, whatever the parts were", () => {
    const template = "{id} [{priority}] {title} (due {due:MM/DD})"
    expect(
      followsTemplate(
        "ENG-12 [High] Old title (due 11/30)",
        "ENG-12",
        template,
      ),
    ).toBe(true)
    expect(followsTemplate("ENG-12 Old title", "ENG-12", template)).toBe(true)
    expect(followsTemplate("ENG-12 [Low] Old title", "ENG-12", template)).toBe(
      true,
    )
    expect(followsTemplate("ENG-12: Fix it", "ENG-12", "{id}: {title}")).toBe(
      true,
    )
    expect(followsTemplate("ENG-12", "ENG-12", "{id}: {title}")).toBe(true)
    expect(followsTemplate("#7 Fix", "#7", "#{id:short} {title}")).toBe(true)
  })

  it("matches what an earlier build left where a bracketed part dropped", () => {
    const template = "{priority}-{id:short} ({due:M/D}): {title}"
    expect(workspaceName(ticket({ title: "Fix it" }), template)).toBe(
      "High-12: Fix it",
    )
    for (const name of ["High-12 : Fix it", "High-12 (): Fix it"]) {
      expect(followsTemplate(name, "ENG-12", template)).toBe(true)
      expect(
        refreshName(ticket({ title: "Fix it" }), { name }, template),
      ).toEqual({ action: "rename", name: "High-12: Fix it", from: name })
    }
    expect(followsTemplate("High-13 : Fix it", "ENG-12", template)).toBe(false)
  })

  it("matches names whose glued word or symbol dropped with its part", () => {
    for (const glue of ["@", "due "]) {
      const template = `{priority} {id:short} ${glue}{due:M/D}: {title:40}`
      expect(followsTemplate("P1 4366: Old title", "HVT-4366", template)).toBe(
        true,
      )
      expect(
        followsTemplate(
          `P1 4366 ${glue}11/30: Old title`,
          "HVT-4366",
          template,
        ),
      ).toBe(true)
      expect(
        followsTemplate(`4366 ${glue}11/30: Old title`, "HVT-4366", template),
      ).toBe(true)
      expect(followsTemplate("P1 4366 Old title", "HVT-4366", template)).toBe(
        false,
      )
    }
  })

  it("doesn't match a name given by hand, or another issue's", () => {
    expect(followsTemplate("Login spike", "ENG-12", "{id}: {title}")).toBe(
      false,
    )
    expect(followsTemplate("ENG-13: Fix it", "ENG-12", "{id}: {title}")).toBe(
      false,
    )
    expect(followsTemplate("Fix it (ENG-12)", "ENG-12", "{id}: {title}")).toBe(
      false,
    )
    expect(followsTemplate("ENG-12: Fix it", "ENG-12", "{title}")).toBe(false)
    expect(followsTemplate("ENG-1.: x", "ENG-12", "{id}: {title}")).toBe(false)
  })
})

describe("refreshName", () => {
  const template = "{id} [{priority}] {title} (due {due:MMM D})"
  const now = ticket({
    title: "Fix login",
    priority: "urgent",
    dueDate: "2026-12-01",
  })

  it("renames a name the template gave when the issue changed", () => {
    expect(
      refreshName(
        now,
        { name: "ENG-12 [High] Fix logins (due Nov 30)" },
        template,
      ),
    ).toEqual({
      action: "rename",
      name: "ENG-12 [Urgent] Fix login (due Dec 1)",
      from: "ENG-12 [High] Fix logins (due Nov 30)",
    })
    expect(
      describeRefresh(
        refreshName(
          ticket({ title: "Fix login" }),
          { name: "ENG-12 Fix it (due Nov 30)" },
          template,
        ),
      ),
    ).toBe(
      'RENAME name="ENG-12 [High] Fix login" from="ENG-12 Fix it (due Nov 30)" section=keep',
    )
  })

  it("keeps a name that fits and leaves one given by hand", () => {
    expect(
      refreshName(
        now,
        { name: "ENG-12 [Urgent] Fix login (due Dec 1)" },
        template,
      ),
    ).toEqual({ action: "keep", name: "ENG-12 [Urgent] Fix login (due Dec 1)" })
    expect(refreshName(now, { name: "Login spike" }, template)).toEqual({
      action: "leave",
      name: "Login spike",
      reason: "named by hand",
    })
    expect(describeRefresh(refreshName(now, { name: "Old" }, "{title}"))).toBe(
      'LEAVE name="Old" reason="tickets.workspaceName has no {id}"',
    )
  })

  it("moves a workspace filed by rank to its priority's section", () => {
    expect(
      refreshName(
        now,
        { name: "ENG-12 [Urgent] Fix login (due Dec 1)", section: "High" },
        template,
      ),
    ).toMatchObject({ action: "rename", section: "Urgent" })
    expect(
      refreshName(
        now,
        { name: "ENG-12 [Urgent] Fix login (due Dec 1)", section: "Bugs" },
        template,
      ),
    ).toMatchObject({ action: "keep" })
    expect(
      refreshName(now, { name: "Mine", section: "High" }, template),
    ).toMatchObject({ action: "leave" })
  })
})

describe("agentPrompt", () => {
  it("leads with the issue and drops its link lines", () => {
    expect(
      agentPrompt(
        ticket({ description: "> Branch: `b`\n> Errors: X\n\nBody" }),
      ),
    ).toBe(
      "Work on issue ENG-12: Fix the login redirect\nhttps://tracker/ENG-12\n\nBody\n",
    )
  })
})

describe("namesTicket", () => {
  it("matches the id as two words of the branch's last segment", () => {
    expect(namesTicket("sam/eng-12-login", "ENG-12")).toBe(true)
    expect(namesTicket("eng-12", "ENG-12")).toBe(true)
    expect(namesTicket("sam/eng-123-login", "ENG-12")).toBe(false)
    expect(namesTicket("eng-12/login", "ENG-12")).toBe(false)
  })
})

describe("queue", () => {
  const OLD_ORDER = [
    "most-urgent",
    "blocker",
    "earliest-due",
    "blocks",
  ] as const

  it("orders by the blocker mark, then priority, then most recently filed by default", () => {
    const issues = [
      assigned("ENG-1", {
        priority: "high",
        createdAt: "2026-11-01T09:00:00Z",
      }),
      assigned("ENG-2", {
        priority: "high",
        createdAt: "2026-11-03T09:00:00Z",
      }),
      assigned("ENG-3", {
        priority: "urgent",
        createdAt: "2026-10-01T09:00:00Z",
      }),
      assigned("ENG-4", {
        priority: "high",
        title: "🛑 Acme can't log in",
        createdAt: "2026-10-01T09:00:00Z",
      }),
      assigned("ENG-5", {
        priority: "high",
        createdAt: "2026-11-02T09:00:00Z",
      }),
      assigned("ENG-6", { priority: "low", createdAt: "2026-11-19T09:00:00Z" }),
      assigned("ENG-7", {
        priority: "low",
        title: "🛑 Beta can't export",
        createdAt: "2026-11-18T09:00:00Z",
      }),
    ]
    // Blockers first, even ahead of an urgent issue, by priority among them.
    expect(queue(issues, [], "🛑").map((i) => i.id)).toEqual([
      "ENG-4",
      "ENG-7",
      "ENG-3",
      "ENG-2",
      "ENG-5",
      "ENG-1",
      "ENG-6",
    ])
    // With no mark, blocker ties everywhere: priority, then the filing date.
    expect(queue(issues, []).map((i) => i.id)).toEqual([
      "ENG-3",
      "ENG-2",
      "ENG-5",
      "ENG-1",
      "ENG-4",
      "ENG-6",
      "ENG-7",
    ])
  })

  it("puts an issue with no readable filing date last within its group, in the order given", () => {
    const issues = [
      assigned("ENG-1"),
      assigned("ENG-2", { createdAt: "not a date" }),
      assigned("ENG-3", { createdAt: "2026-11-01" }),
      assigned("ENG-4", { createdAt: null }),
      assigned("ENG-5", { createdAt: "2026-11-02" }),
      assigned("ENG-6", { priority: "urgent" }),
    ]
    expect(queue(issues, []).map((i) => i.id)).toEqual([
      "ENG-6",
      "ENG-5",
      "ENG-3",
      "ENG-1",
      "ENG-2",
      "ENG-4",
    ])
  })

  it("orders by each key on its own", () => {
    const issues = [
      assigned("ENG-1", { priority: "low", createdAt: "2026-11-03" }),
      assigned("ENG-2", { priority: "urgent", dueDate: "2026-12-01" }),
      assigned("ENG-3", { title: "🛑 Down", createdAt: "2026-11-01" }),
      assigned("ENG-4", { blocks: true, dueDate: "2026-11-15" }),
    ]
    const by = (key: QueueOrderKey) =>
      queue(issues, [], "🛑", { order: [key] }).map((i) => i.id)
    expect(by("most-urgent")).toEqual(["ENG-2", "ENG-3", "ENG-4", "ENG-1"])
    expect(by("blocker")).toEqual(["ENG-3", "ENG-1", "ENG-2", "ENG-4"])
    expect(by("earliest-due")).toEqual(["ENG-4", "ENG-2", "ENG-1", "ENG-3"])
    expect(by("blocks")).toEqual(["ENG-4", "ENG-1", "ENG-2", "ENG-3"])
    expect(by("newest")).toEqual(["ENG-1", "ENG-3", "ENG-2", "ENG-4"])
  })

  it("takes each pair either way round, its missing values still last", () => {
    const issues = [
      assigned("ENG-1", { dueDate: "2026-11-01", createdAt: "2026-11-03" }),
      assigned("ENG-2", { dueDate: "someday", createdAt: "2026-11-01" }),
      assigned("ENG-3", { dueDate: "2026-12-01", createdAt: "bad" }),
      assigned("ENG-4", { priority: "urgent", dueDate: "2026-11-15" }),
    ]
    const by = (key: QueueOrderKey) =>
      queue(issues, [], "🛑", { order: [key] }).map((i) => i.id)
    expect(by("earliest-due")).toEqual(["ENG-1", "ENG-4", "ENG-3", "ENG-2"])
    expect(by("latest-due")).toEqual(["ENG-3", "ENG-4", "ENG-1", "ENG-2"])
    expect(by("newest")).toEqual(["ENG-1", "ENG-2", "ENG-3", "ENG-4"])
    expect(by("oldest")).toEqual(["ENG-2", "ENG-1", "ENG-3", "ENG-4"])
    expect(by("most-urgent")).toEqual(["ENG-4", "ENG-1", "ENG-2", "ENG-3"])
    expect(by("least-urgent")).toEqual(["ENG-1", "ENG-2", "ENG-3", "ENG-4"])
    expect(
      queue(issues, [], undefined, {
        order: ["most-urgent", "latest-due"],
      }).map((i) => i.id),
    ).toEqual(["ENG-4", "ENG-3", "ENG-1", "ENG-2"])
  })

  it("follows a custom order", () => {
    const issues = [
      assigned("ENG-1", { priority: "urgent", dueDate: "2026-12-01" }),
      assigned("ENG-2", { priority: "low", dueDate: "2026-11-01" }),
      assigned("ENG-3", {
        priority: "high",
        dueDate: "2026-12-01",
        createdAt: "2026-11-05",
      }),
      assigned("ENG-4", { priority: "medium", dueDate: "2026-12-01" }),
    ]
    // Same due date: the filed one first, then by priority among the rest.
    expect(
      queue(issues, [], undefined, {
        order: ["earliest-due", "newest", "most-urgent"],
      }).map((i) => i.id),
    ).toEqual(["ENG-2", "ENG-3", "ENG-1", "ENG-4"])
  })

  it("orders by priority, then due date, then blocking other work, when told to", () => {
    const issues = [
      assigned("ENG-1", { priority: "low" }),
      assigned("ENG-2", { priority: "high", dueDate: "2026-11-02" }),
      assigned("ENG-3", { priority: "high", dueDate: "2026-11-01" }),
      assigned("ENG-4", { priority: "high", blocks: true }),
      assigned("ENG-5", { priority: "none" }),
      assigned("ENG-6", { priority: "urgent" }),
      assigned("ENG-7", { priority: "high" }),
      assigned("ENG-8", {
        priority: "high",
        dueDate: "2026-11-02",
        blocks: true,
      }),
    ]
    // A deadline orders work within a priority; blocking breaks a tie.
    expect(
      queue(issues, [], undefined, { order: [...OLD_ORDER] }).map((i) => i.id),
    ).toEqual([
      "ENG-6",
      "ENG-3",
      "ENG-8",
      "ENG-2",
      "ENG-4",
      "ENG-7",
      "ENG-1",
      "ENG-5",
    ])
  })

  it("puts a blocker mark before an earlier due date", () => {
    const issues = [
      assigned("ENG-1", { priority: "high", dueDate: "2026-11-01" }),
      assigned("ENG-2", { priority: "high", title: "🛑 Acme can't log in" }),
    ]
    expect(
      queue(issues, [], "🛑", { order: [...OLD_ORDER] }).map((i) => i.id),
    ).toEqual(["ENG-2", "ENG-1"])
  })

  it("puts issues with the blocker mark first, ahead of a more urgent one", () => {
    const issues = [
      assigned("ENG-1", { priority: "high", blocks: true }),
      assigned("ENG-2", { priority: "high", title: "🛑 Acme can't log in" }),
      assigned("ENG-3", { priority: "urgent" }),
    ]
    expect(queue(issues, [], "🛑").map((i) => i.id)).toEqual([
      "ENG-2",
      "ENG-3",
      "ENG-1",
    ])
    // With the old order, only within their priority.
    expect(
      queue(issues, [], "🛑", { order: [...OLD_ORDER] }).map((i) => i.id),
    ).toEqual(["ENG-3", "ENG-2", "ENG-1"])
    expect(describeTicket(issues[1] as Assigned, undefined, "🛑")).toContain(
      " blocker ",
    )
  })

  it("leaves out a read-only tracker's issues only when asked to", () => {
    const issues = [
      assigned("ENG-1", { priority: "high" }),
      assigned("NOAH-2", { priority: "urgent", link: true }),
    ]
    expect(queue(issues, []).map((i) => i.id)).toEqual(["NOAH-2", "ENG-1"])
    expect(
      queue(issues, [], undefined, { linked: false }).map((i) => i.id),
    ).toEqual(["ENG-1"])
  })

  it("counts a workspace in another project of the workspace app as started", () => {
    const issues = [assigned("ENG-1"), assigned("ENG-2")]
    const elsewhere = [
      { integration: "superset", id: "w1", branch: "sam/eng-1-fix-login" },
    ]
    expect(queue(issues, elsewhere).map((i) => i.id)).toEqual(["ENG-2"])
  })

  it("leaves out work already started or split up", () => {
    const issues = [
      assigned("ENG-1", { openSubIssues: true }),
      assigned("ENG-2", { pullRequests: ["https://h/pull/3"] }),
      assigned("ENG-3"),
      assigned("ENG-4", { description: "> Branch: `custom`" }),
      assigned("ENG-5"),
    ]
    const workspaces = [{ branch: "sam/eng-3-x" }, { branch: "custom" }]
    expect(queue(issues, workspaces).map((i) => i.id)).toEqual(["ENG-5"])
  })

  it("describes a ticket with its rank", () => {
    expect(
      describeTicket(
        assigned("ENG-1", { priority: "urgent", state: "Todo", blocks: true }),
        ["Urgent", "P0", "P1", "P2", "Audit"],
      ),
    ).toBe(
      'TICKET ENG-1 "Urgent" due=none filed=unknown [Todo] blocks-other-work "ENG-1" https://tracker/ENG-1',
    )
  })

  it("says when a ticket was filed and who filed it", () => {
    expect(
      describeTicket(
        assigned("ENG-1", {
          createdAt: "2026-10-30T14:02:11.000Z",
          creator: "Sam Lee",
          dueDate: "2026-11-20",
        }),
      ),
    ).toBe(
      'TICKET ENG-1 "Medium" due=2026-11-20 filed=2026-10-30 by="Sam Lee" "ENG-1" https://tracker/ENG-1',
    )
    // A date with no author still shows; an author with no date does too.
    expect(
      describeTicket(assigned("ENG-1", { createdAt: "2026-10-30" })),
    ).toContain(" filed=2026-10-30 ")
    expect(describeTicket(assigned("ENG-1", { creator: "Sam" }))).toContain(
      ' filed=unknown by="Sam" ',
    )
  })
})

describe("parsePriorities", () => {
  it("takes priorities or rank names, in any case", () => {
    expect(
      parsePriorities("Urgent, p0", ["Urgent", "P0", "P1", "P2", "Audit"]),
    ).toEqual(["urgent", "high"])
    expect(parsePriorities("low,none")).toEqual(["low", "none"])
    expect(() => parsePriorities("p7")).toThrow(/unknown priority `p7`/)
  })
})

describe("pickRepository", () => {
  const here: Repository = {
    name: "ai-assistant",
    remote: "github.com/bitfab/ai-assistant",
    path: "/code/ai-assistant",
    current: true,
  }
  const noah: Repository = {
    name: "Noah Server",
    remote: "github.com/bitfab/noah-server",
    path: "/code/noah-server",
  }
  const web: Repository = { name: "web", remote: null, path: null }
  const repositories = [here, noah, web]
  const issue = (title: string, description = "", project?: string) => ({
    title,
    description,
    project,
  })
  const none = () => false

  it("reads a name with regex characters as plain text", () => {
    const dotted: Repository = { name: "web.v2", remote: null, path: null }
    expect(
      pickRepository(issue("Lands in web.v2"), [here, dotted], new Map(), none),
    ).toMatchObject({ repository: dotted, from: "named" })
    expect(
      pickRepository(issue("Lands in webxv2"), [here, dotted], new Map(), none),
    ).toMatchObject({ from: "unsure" })
  })

  it("takes the only repository there is", () => {
    expect(pickRepository(issue("Anything"), [here], new Map(), none)).toEqual({
      repository: here,
      from: "only",
    })
  })

  it("takes the one repository the issue names, by name, folder, or remote", () => {
    for (const text of [
      "The scenarios live in noah-server",
      "See bitfab/noah-server#12",
      "In Noah Server, add a bottle",
    ]) {
      expect(
        pickRepository(issue("Bottle", text), repositories, new Map(), none),
      ).toEqual({ repository: noah, from: "named" })
    }
  })

  it("doesn't read a longer word or a link as the repository's name", () => {
    expect(
      pickRepository(
        issue(
          "Bottle",
          "Like noah-server-legacy did. https://github.com/bitfab/noah-server/pull/3",
        ),
        repositories,
        new Map(),
        none,
      ),
    ).toEqual({ from: "unsure", candidates: [] })
  })

  it("leaves names under three letters and the branch line out", () => {
    expect(
      pickRepository(
        issue("Fix the web view", "> Branch: `ai-assistant-fix`\n\nIt breaks."),
        [here, noah, { name: "ui" }],
        new Map(),
        none,
      ),
    ).toEqual({ from: "unsure", candidates: [] })
  })

  it("maps the issue's tracker project when it names no one repository", () => {
    const mapping = new Map([["scenarios", "noah-server"]])
    expect(
      pickRepository(
        issue("Create a bottle", "", "Scenarios"),
        repositories,
        mapping,
        none,
      ),
    ).toEqual({ repository: noah, from: "project" })
    // A repository the issue names wins over its project's.
    expect(
      pickRepository(
        issue("Create a bottle in ai-assistant", "", "Scenarios"),
        repositories,
        mapping,
        none,
      ),
    ).toEqual({ repository: here, from: "named" })
    // A mapping to a repository the integration doesn't list is no answer.
    expect(
      pickRepository(
        issue("Create a bottle", "", "Scenarios"),
        [here, web],
        mapping,
        none,
      ),
    ).toEqual({ from: "unsure", candidates: [] })
  })

  it("takes the checkout that holds the paths the issue names", () => {
    const exists = (file: string) =>
      file === "/code/noah-server/src/scenarios/generate.ts"
    expect(
      pickRepository(
        issue(
          "Bottle",
          "Change `src/scenarios/generate.ts` and src/bottle.ts.",
        ),
        repositories,
        new Map(),
        exists,
      ),
    ).toEqual({ repository: noah, from: "code" })
    // Among the repositories it names, when it names several.
    expect(
      pickRepository(
        issue(
          "Bottle",
          "Opened in ai-assistant, but src/scenarios/generate.ts is in noah-server.",
        ),
        repositories,
        new Map(),
        exists,
      ),
    ).toEqual({ repository: noah, from: "code" })
  })

  it("is unsure when two checkouts hold as many of its paths, never defaulting to this one", () => {
    expect(
      pickRepository(
        issue("Bottle", "Change src/index.ts"),
        repositories,
        new Map(),
        () => true,
      ),
    ).toEqual({ from: "unsure", candidates: [] })
    expect(
      pickRepository(
        issue("ai-assistant and noah-server both"),
        repositories,
        new Map(),
        none,
      ),
    ).toEqual({ from: "unsure", candidates: [here, noah] })
  })

  it("describes the pick for the TICKET line", () => {
    expect(describeRepository({ repository: here, from: "named" })).toBe(
      ' repo="ai-assistant" from=named here',
    )
    expect(describeRepository({ repository: noah, from: "project" })).toBe(
      ' repo="Noah Server" from=project',
    )
    expect(describeRepository({ from: "unsure", candidates: [] })).toBe(
      " repo=?",
    )
    expect(
      describeRepository({ from: "unsure", candidates: [here, noah] }),
    ).toBe(' repo=? candidates="ai-assistant,Noah Server"')
  })
})

describe("namedPaths", () => {
  it("reads repo-relative paths and leaves links and absolute paths out", () => {
    expect(
      namedPaths(
        "Change `src/a.ts`, ./lib/b.ts. and packages/dev/flows. See https://x.dev/src/c.ts and /etc/hosts.",
      ),
    ).toEqual(["src/a.ts", "lib/b.ts", "packages/dev/flows"])
  })
})

describe("git worktrees", () => {
  it("reads each branch checked out in a worktree", () => {
    const porcelain = [
      "worktree /repo",
      "HEAD abc",
      "branch refs/heads/main",
      "",
      "worktree /w/eng-12",
      "HEAD def",
      "branch refs/heads/sam/eng-12-x",
      "",
      "worktree /w/detached",
      "HEAD 123",
      "detached",
      "",
    ].join("\n")
    expect(gitWorktrees(porcelain).map((w) => w.branch)).toEqual([
      "main",
      "sam/eng-12-x",
    ])
  })
})

describe("reuse", () => {
  it("takes the issue's branch under this branch's owner", () => {
    const reuse = planReuse(ticket(), [], "sam/scratch")
    expect(describeReuse(reuse as never)).toBe(
      'REUSE ENG-12 "Fix the login redirect" branch=sam/scratch -> sam/eng-12-fix-the-login-redirect name="ENG-12: Fix the login redirect" section=keep branch-line=add state=move',
    )
    expect(planReuse(ticket(), [], "sam/eng-12-wip")).toMatchObject({
      branch: "sam/eng-12-wip",
    })
    expect(
      planReuse(ticket({ description: "> Branch: `amy/login`" }), [], "x"),
    ).toMatchObject({ branch: "amy/login", addLine: false })
  })

  it("leaves an issue another workspace has, and moves only when asked", () => {
    expect(
      planReuse(ticket(), [{ name: "other", branch: "amy/eng-12-x" }], "sam/a"),
    ).toMatchObject({ action: "exists" })
    expect(planReuse(ticket(), [], "sam/a", { section: null })).toMatchObject({
      section: null,
    })
    expect(planReuse(ticket(), [], "sam/a", { byRank: true })).toMatchObject({
      section: "High",
    })
  })

  it("names untracked work after its title", () => {
    const rename = planRename("Try the new cache!", "sam/scratch")
    expect(describeReuse(rename)).toBe(
      'REUSE "Try the new cache!" branch=sam/scratch -> sam/try-the-new-cache name="Try the new cache!" section=keep',
    )
    expect(() => planRename("!!", "main")).toThrow(/no letters or digits/)
    expect(slugify("a long title that goes on", 12)).toBe("a-long-title")
    expect(slugify("a long title that goes on", 13)).toBe("a-long-title")
  })

  it("renames the branch unless it's pushed or taken", () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), "work-git-"))
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim()
    try {
      git("init", "-q", "-b", "sam/scratch")
      git(
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "x",
      )
      git("branch", "sam/taken")
      const to = (branch: string) =>
        ({ ...planRename("x", "sam/scratch"), branch }) as const
      expect(renameBranch(to("sam/taken"), repo)).toMatch(
        /^FAILED workspace a branch named sam\/taken/,
      )
      expect(renameBranch(to("sam/scratch"), repo)).toBe(
        "KEPT branch=sam/scratch",
      )
      expect(renameBranch(to("sam/new"), repo)).toBe("RENAMED branch=sam/new")
      expect(git("branch", "--show-current")).toBe("sam/new")
      git("config", "branch.sam/new.remote", ".")
      git("config", "branch.sam/new.merge", "refs/heads/sam/taken")
      expect(
        renameBranch({ ...to("sam/other"), from: "sam/new" }, repo),
      ).toMatch(/already pushed/)
      git("config", "--unset", "branch.sam/new.remote")
      git("config", "--unset", "branch.sam/new.merge")
      expect(
        renameBranch(
          { ...to("sam/it's"), from: "sam/new" },
          repo,
          "git branch -m <name> && echo renamed by the stack",
        ),
      ).toBe("RENAMED branch=sam/it's")
      expect(git("branch", "--show-current")).toBe("sam/it's")
    } finally {
      fs.rmSync(repo, { recursive: true, force: true })
    }
  })
})

describe("untracked work in a new workspace", () => {
  it("names it after its title, on a branch from it, in this one's section", () => {
    const start = planUntracked("Move the hooks into bridges/", [
      { branch: "main", section: "Refactors", current: true },
    ])
    expect(describeUntracked(start, "p.md")).toBe(
      'START "Move the hooks into bridges/" name="Move the hooks into bridges/" branch=move-the-hooks-into-bridges exact=no section="Refactors" state=keep prompt=p.md',
    )
    expect(
      planUntracked("x", [{ current: true, section: "A" }], { section: null }),
    ).toMatchObject({ section: null })
    expect(
      planUntracked("x", [{ current: true, section: "A" }], {
        otherRepository: true,
      }),
    ).toMatchObject({ section: null })
    // The current one is in another of the app's projects, with its own sections.
    expect(
      planUntracked("x", [{ current: true, section: "A", repository: "api" }]),
    ).toMatchObject({ section: null })
    expect(() => planUntracked("!!", [])).toThrow(/no letters or digits/)
  })

  it("starts nothing when a workspace is already on its branch", () => {
    expect(
      describeUntracked(
        planUntracked("Try the cache", [
          { name: "cache", branch: "sam/try-the-cache" },
        ]),
      ),
    ).toBe('EXISTS "Try the cache" workspace="cache" branch=sam/try-the-cache')
  })

  it("hands the agent the title and the notes", () => {
    expect(untrackedPrompt("Try the cache", "Use redis.\n")).toBe(
      "Work on: Try the cache\n\nUse redis.\n",
    )
    expect(untrackedPrompt("Try the cache", "Try the cache")).toBe(
      "Work on: Try the cache\n",
    )
  })
})

describe("issuesOf", () => {
  const short = "{priority}-{id:short} ({due:M/D}): {title}"

  it("takes the recorded issue, the branch's, the linked one, then the name's", () => {
    const ws = { name: "ENG-4: x", branch: "sam/eng-2-x", issue: "ENG-3" }
    expect(issuesOf(ws, ["ENG"], [], "ENG-1")).toEqual(["ENG-1"])
    expect(issuesOf(ws, ["ENG"], [])).toEqual(["ENG-2"])
    expect(issuesOf({ ...ws, branch: "sam/x" }, ["ENG"], [])).toEqual(["ENG-3"])
    expect(issuesOf({ name: ws.name }, ["ENG"], [])).toEqual(["ENG-4"])
    expect(issuesOf({ name: "#12 Fix" }, ["#"], [])).toEqual(["#12"])
  })

  it("reads a short id only where the template puts it", () => {
    const ws = { name: "P1-3682 (12/9): Look up 5 bottles", branch: "audit" }
    expect(issuesOf(ws, ["HVT"], [short])).toEqual(["HVT-3682"])
    expect(issuesOf(ws, ["HVT", "INF"], [short])).toEqual([
      "HVT-3682",
      "INF-3682",
    ])
    expect(issuesOf({ name: "Try 5 caches" }, ["HVT"], [short])).toEqual([])
  })

  it("doesn't take part of a longer word for an id", () => {
    for (const branch of ["strengthen-12", "eng-12b", "main"]) {
      expect(issuesOf({ name: "x", branch }, ["ENG"], [])).toEqual([])
    }
  })
})

describe("planNames", () => {
  const naming = {
    template: "{priority}-{id:short} ({due:M/D}): {title}",
    ranks: ["Urgent", "P0", "P1", "P2", "Audit"],
    earlier: ["{id}: {title}"],
  }
  const row = (id: string, name: string, branch = "sam/eng-12-x") => ({
    integration: "superset",
    id,
    name,
    branch,
  })
  const read = {
    ...ticket({ title: "Fix login", priority: "urgent" }),
    dueDate: "2026-12-09",
  }
  const plan = (
    workspaces: Workspace[],
    tickets: Parameters<typeof planNames>[1] = [read],
  ) => planNames(workspaces, tickets, ["ENG"], () => naming)

  it("asks for each issue once, and only those a rename could need", () => {
    expect(
      plan(
        [
          row("a", "P0-12: Old"),
          row("b", "ENG-12: Old"),
          row("c", "Login spike", "sam/eng-13-spike"),
        ],
        [],
      ),
    ).toEqual({
      read: ["ENG-12"],
      rename: [],
      keep: 0,
      skip: [
        {
          integration: "superset",
          id: "c",
          issue: "ENG-13",
          name: "Login spike",
          reason: "named by hand",
        },
      ],
    })
  })

  it("renames stale names, an earlier template's included, and keeps the rest", () => {
    const name = "Urgent-12 (12/9): Fix login"
    const out = plan([
      row("a", "P0-12 : Old"),
      row("b", "ENG-12: Old"),
      row("c", name),
    ])
    expect(out.rename.map((r) => [r.id, r.from, r.name])).toEqual([
      ["a", "P0-12 : Old", name],
      ["b", "ENG-12: Old", name],
    ])
    expect(out.keep).toBe(1)
    expect(out.read).toEqual([])
  })

  it("renames a closed issue's workspace and says it's closed", () => {
    const [done] = plan(
      [row("a", "P0-12: Old")],
      [{ ...read, stage: "done" }],
    ).rename
    expect(done).toMatchObject({ closed: "done" })
  })

  it("leaves the section to planSections", () => {
    const name = "Urgent-12 (12/9): Fix login"
    const out = plan([
      { ...row("a", "P0-12: Old"), section: "P0" },
      { ...row("b", name), section: "P0" },
    ])
    expect(out.rename).toEqual([
      {
        integration: "superset",
        id: "a",
        issue: "ENG-12",
        from: "P0-12: Old",
        name,
      },
    ])
    expect(out.keep).toBe(1)
  })

  it("skips what it can't tell, and a failed read isn't a missing issue", () => {
    const reasons = (
      workspace: Workspace,
      tickets?: Parameters<typeof planNames>[1],
    ) => plan([workspace], tickets).skip.map((s) => s.reason)
    expect(reasons(row("a", "local", "main"))).toEqual(["no issue found"])
    expect(reasons(row("/w/x", "/w/x"))).toEqual([
      "a git worktree is known by its path and has no name to change",
    ])
    expect(
      reasons(row("a", "P0-12: Old"), [{ id: "ENG-12", missing: true }]),
    ).toEqual(["the tracker has no ENG-12"])
    expect(
      reasons(row("a", "P0-12: Old"), [{ id: "ENG-12", error: "timed out" }]),
    ).toEqual(["couldn't read ENG-12: timed out"])
  })

  it("refuses a ticket missing a field the name uses, rather than drop it", () => {
    const { dueDate: _, ...partial } = read
    expect(() => plan([row("a", "P0-12: Old")], [partial])).toThrow(/"dueDate"/)
    expect(() =>
      plan([row("a", "P0-12: Old")], [{ ...read, priority: "P0" as never }]),
    ).toThrow(/priority "P0"/)
    expect(
      plan([row("a", "P0-12: Old")], [{ ...read, priority: null }]).rename[0]
        .name,
    ).toBe("12 (12/9): Fix login")
  })
})

describe("planSections", () => {
  const naming = {
    template: "{id}: {title}",
    ranks: ["Urgent", "P0", "P1", "P2", "Audit"],
    earlier: [],
  }
  const row = (id: string, section: string | null, name = "ENG-12: Old") => ({
    integration: "superset",
    id,
    name,
    branch: "sam/eng-12-x",
    section,
  })
  const read = ticket({ title: "Fix login", priority: "urgent" })
  const plan = (
    workspaces: Workspace[],
    tickets: Parameters<typeof planSections>[1] = [read],
  ) => planSections(workspaces, tickets, ["ENG"], () => naming)

  it("moves what sits in another priority's section or in none, names untouched", () => {
    const out = plan([
      row("a", "P0"),
      row("b", "P1", "Login spike"),
      row("c", "Urgent"),
      row("d", "Bugs"),
      row("e", null),
    ])
    expect(out.move.map((m) => [m.id, m.name, m.from, m.section])).toEqual([
      ["a", "ENG-12: Old", "P0", "Urgent"],
      ["b", "Login spike", "P1", "Urgent"],
      ["e", "ENG-12: Old", null, "Urgent"],
    ])
    expect(out.keep).toBe(1)
    expect(out.skip.map((s) => [s.id, s.reason])).toEqual([
      ["d", "in a section that isn't a priority's"],
    ])
  })

  it("files one in no section in the section already there, else a new one", () => {
    const out = plan([
      row("a", null),
      row("b", "🔥 Urgent"),
      { ...row("c", " "), repository: "web" },
    ])
    expect(out.move.map((m) => [m.id, m.from, m.section])).toEqual([
      ["a", null, "🔥 Urgent"],
      ["c", null, "Urgent"],
    ])
  })

  it("spells a section it makes one way for every move to it", () => {
    for (const rows of [
      [row("a", "p0"), row("b", null)],
      [row("b", null), row("a", "p0")],
    ]) {
      const { move } = plan(rows)
      expect(move).toHaveLength(2)
      expect(new Set(move.map((m) => m.section)).size).toBe(1)
    }
  })

  it("leaves one in no section with no issue, or whose issue has no priority", () => {
    const out = plan(
      [row("a", null), { ...row("b", null, "spike"), branch: "spike" }],
      [{ ...read, priority: "none" }],
    )
    expect(out.move).toEqual([])
    expect(out.keep).toBe(0)
    expect(out.skip.map((s) => [s.id, s.issue, s.reason])).toEqual([
      ["a", "ENG-12", "in no section, and its issue has no priority"],
      ["b", undefined, "no issue found"],
    ])
  })

  it("never takes a section it wasn't given, or a git worktree, for none", () => {
    const { section: _, ...unknown } = row("a", null)
    const out = plan([unknown, row("/w/x", null, "/w/x")])
    expect(out.move).toEqual([])
    expect(out.skip.map((s) => s.reason)).toEqual([
      "its section isn't known",
      "a git worktree has no sidebar section",
    ])
  })

  it("knows a section the app lowercased, and keeps its spelling", () => {
    const out = plan([row("a", "p0"), row("b", "urgent")])
    expect(out.move.map((m) => [m.id, m.section])).toEqual([["a", "urgent"]])
    expect(out.keep).toBe(1)
    expect(
      refreshName(read, row("a", "p0"), naming.template, naming.ranks),
    ).toMatchObject({ section: "urgent" })
  })

  it("moves to the section already there, in the workspace's own repository", () => {
    const out = plan([
      row("a", "🔥 P0"),
      row("b", "Urgent!"),
      { ...row("c", "P0"), repository: "web" },
    ])
    expect(out.move.map((m) => [m.id, m.section])).toEqual([
      ["a", "Urgent!"],
      ["c", "Urgent"],
    ])
    expect(out.keep).toBe(1)
  })

  it("reads only the issues of workspaces in a priority's section or none", () => {
    expect(plan([row("a", "Bugs")], []).read).toEqual([])
    expect(plan([row("a", "P0"), row("b", "P1")], []).read).toEqual(["ENG-12"])
    expect(plan([row("a", null)], []).read).toEqual(["ENG-12"])
  })

  it("refuses a ticket with no priority given, rather than move it to none's", () => {
    const { priority: _, ...partial } = read
    expect(() => plan([row("a", "P0")], [partial])).toThrow(/"priority"/)
    expect(
      plan([row("a", "P0")], [{ ...read, priority: null }]).move[0].section,
    ).toBe("Audit")
  })
})

describe("work.ts", () => {
  let dir: string
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
    process.exitCode = undefined
    vi.restoreAllMocks()
  })

  function capture(argv: string[]): string {
    const log = vi.spyOn(console, "log").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
    main(argv)
    const out = log.mock.calls.map((c) => c.join(" ")).join("\n")
    vi.restoreAllMocks()
    return out
  }

  it("plans from an input file and writes each prompt", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "work-"))
    const input = path.join(dir, "start.json")
    fs.writeFileSync(
      input,
      JSON.stringify({ tickets: [ticket(), { id: "ENG-9", missing: true }] }),
    )
    const out = capture(["plan", "--input", input, "--no-section"])
    const prompt = path.join(dir, "prompts", "ENG-12.md")
    expect(out).toContain(`section=none state=move prompt=${prompt}`)
    expect(out).toContain("SKIP ENG-9 not found")
    expect(fs.readFileSync(prompt, "utf8")).toMatch(/^Work on issue ENG-12/)
  })

  it("plans untracked work from --title and --notes", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "work-"))
    const input = path.join(dir, "start.json")
    const notes = path.join(dir, "notes.md")
    fs.writeFileSync(input, JSON.stringify({ workspaces: [] }))
    fs.writeFileSync(notes, "Keep the behaviour the same.")
    const out = capture([
      "plan",
      "--input",
      input,
      "--title",
      "Try the cache",
      "--notes",
      notes,
      "--no-section",
    ])
    const prompt = path.join(dir, "prompts", "try-the-cache.md")
    expect(out).toBe(
      `START "Try the cache" name="Try the cache" branch=try-the-cache exact=no section=none state=keep prompt=${prompt}`,
    )
    expect(fs.readFileSync(prompt, "utf8")).toBe(
      "Work on: Try the cache\n\nKeep the behaviour the same.\n",
    )
    fs.writeFileSync(input, JSON.stringify({ tickets: [ticket()] }))
    capture(["plan", "--input", input, "--title", "x"])
    expect(process.exitCode).toBe(2)
  })

  /** A git repo `name` in `dir`, with `config` when given. */
  function repo(name: string, config?: object | string): string {
    const at = path.join(fs.realpathSync(dir), name)
    execFileSync("git", ["init", "-q", "-b", "main", at])
    if (config !== undefined) {
      fs.mkdirSync(path.join(at, ".agent-flows"))
      fs.writeFileSync(
        path.join(at, ".agent-flows", "config.json"),
        typeof config === "string" ? config : JSON.stringify(config),
      )
    }
    return at
  }

  const API = {
    version: 7,
    repo: { baseBranch: "trunk" },
    tickets: {
      workspaceName: "api {priority}: {title}",
      ranks: ["Urgent", "P0", "P1", "P2", "Audit"],
    },
  }
  const WEB = {
    version: 7,
    repo: { baseBranch: "develop" },
    tickets: {
      workspaceName: "[{priority}] {id:short} {title}",
      ranks: ["S0", "S1", "S2", "S3", "S4"],
    },
  }

  /** `plan` run in `cwd` for work landing in `web`. */
  function planInto(
    cwd: string,
    web: string | null,
    ...args: string[]
  ): string[] {
    fs.writeFileSync(
      path.join(cwd, "start.json"),
      JSON.stringify({
        tickets: [ticket()],
        workspaces: [{ branch: "main", section: "Here", current: true }],
        repositories: [
          { name: "api", path: cwd, current: true },
          { name: "Web", remote: "github.com/acme/web-app", path: web },
        ],
      }),
    )
    return execFileSync(
      "node",
      [
        path.join(import.meta.dirname, "work.ts"),
        ...["plan", "--input", "start.json", ...args],
      ],
      { cwd, encoding: "utf8" },
    )
      .trim()
      .split("\n")
  }

  it("names and ranks work in another repository by that repository's config", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "work-"))
    const api = repo("api", API)
    const web = repo("web", WEB)
    const into = ["--workspaces-repository", "web-app"]
    const [line, start] = planInto(api, web, ...into)
    expect(line).toBe(`REPOSITORY "Web" path="${web}" config=own base=develop`)
    expect(start).toContain('name="[S1] 12 Fix the login redirect"')
    expect(start).toContain('section="S1"')
    // --ranks still wins.
    const [, ranked] = planInto(api, web, ...into, "--ranks", "A,B,C,D,E")
    expect(ranked).toContain('name="[B] 12 Fix the login redirect"')
    expect(ranked).toContain('section="B"')
    // Without the flag, this repository's config, and no REPOSITORY line.
    const [own] = planInto(api, web)
    expect(own).toContain('name="api P0: Fix the login redirect"')
    expect(own).toContain('section="P0"')
  })

  it("uses the repo's config when run from inside its git dir", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "work-"))
    const api = repo("api", API)
    const inside = path.join(api, ".git", "agent-flows", "start-work", "ENG-12")
    fs.mkdirSync(inside, { recursive: true })
    const [start] = planInto(inside, null)
    expect(start).toContain('name="api P0: Fix the login redirect"')
    expect(start).toContain('section="P0"')
  })

  it("stops when no usable config can be found, naming where it looked", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "work-"))
    const planIn = (cwd: string) => {
      fs.writeFileSync(
        path.join(cwd, "start.json"),
        JSON.stringify({ tickets: [ticket()] }),
      )
      return spawnSync(
        "node",
        [
          path.join(import.meta.dirname, "work.ts"),
          ...["plan", "--input", "start.json"],
        ],
        { cwd, encoding: "utf8" },
      )
    }
    const bare = repo("bare")
    const inside = path.join(bare, ".git", "agent-flows")
    fs.mkdirSync(inside)
    for (const cwd of [bare, inside]) {
      const result = planIn(cwd)
      expect(result.status).toBe(2)
      expect(result.stdout).toBe("")
      expect(result.stderr).toContain(
        path.join(bare, ".agent-flows", "config.json"),
      )
      expect(result.stderr).toContain(path.join(inside, "config.json"))
    }
    const broken = planIn(repo("broken", "{"))
    expect(broken.status).toBe(2)
    expect(broken.stderr).toContain("is invalid: not valid JSON")
  })

  it("applies this machine's override in the other repository", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "work-"))
    const api = repo("api", API)
    const web = repo("web", WEB)
    const local = path.join(web, ".git", "agent-flows")
    fs.mkdirSync(local, { recursive: true })
    fs.writeFileSync(
      path.join(local, "config.json"),
      JSON.stringify({ version: 7, tickets: { workspaceName: "mine {id}" } }),
    )
    expect(planInto(api, web, "--workspaces-repository", "web")[1]).toContain(
      'name="mine ENG-12"',
    )
  })

  it("falls back to this repository's config, not its base, and says why", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "work-"))
    const api = repo("api", API)
    const bare = repo("bare")
    const broken = repo("broken", "{")
    const gone = path.join(dir, "gone")
    for (const [web, reason] of [
      [bare, "it has no .agent-flows/config.json"],
      [broken, "its .agent-flows/config.json is invalid: not valid JSON"],
      [gone, `its checkout ${gone} doesn't exist`],
      [null, "it has no checkout on this machine"],
    ] as const) {
      const [line, start] = planInto(api, web, "--workspaces-repository", "web")
      expect(line).toContain("config=this base=default reason=")
      expect(line).toContain(reason)
      expect(start).toContain('name="api P0: Fix the login redirect"')
      expect(start).toContain('section="P0"')
    }
  })

  it("uses the defaults for what the other repository's config leaves out", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "work-"))
    const api = repo("api", API)
    const web = repo("web", { version: 7, repo: { baseBranch: "main" } })
    const [line, start] = planInto(api, web, "--workspaces-repository", "web")
    expect(line).toContain("config=own base=main")
    expect(start).toContain('name="ENG-12: Fix the login redirect"')
  })

  it("plans as usual when the repository named is this one", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "work-"))
    const api = repo("api", API)
    const [line, start] = planInto(api, null, "--workspaces-repository", "api")
    expect(line).toBe(
      `REPOSITORY "api" path="${api}" config=own base=trunk here`,
    )
    expect(start).toContain('section="P0"')
  })

  it("finds an issue already open in the other repository's worktrees", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "work-"))
    const api = repo("api", API)
    const web = repo("web", WEB)
    execFileSync("git", ["-C", web, "checkout", "-q", "-b", "sam/eng-12-fix"])
    expect(planInto(api, web, "--workspaces-repository", "web")[1]).toContain(
      "EXISTS ENG-12",
    )
    expect(planInto(api, web)[0]).toContain("START ENG-12")
  })

  it("finds a repository by name, then by what its remote or path ends in", () => {
    const list: Repository[] = [
      { name: "web" },
      { name: "Site", remote: "github.com/acme/web" },
      { name: "/code/api", path: "/code/api" },
    ]
    expect(findRepository("WEB", list).name).toBe("web")
    expect(findRepository("acme/web", list).name).toBe("Site")
    expect(findRepository("api", list).name).toBe("/code/api")
    expect(() => findRepository("ios", list)).toThrow(
      "no repository is named `ios` (there are: web, Site, /code/api)",
    )
    expect(() => findRepository("web", list.slice(1))).not.toThrow()
    expect(() =>
      findRepository("web", [
        { name: "a", path: "/x/web" },
        { name: "b", path: "/y/web" },
      ]),
    ).toThrow("more than one repository is")
  })

  it("files by priority here and with --workspaces-repository", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "work-"))
    const input = path.join(dir, "start.json")
    fs.writeFileSync(
      input,
      JSON.stringify({
        tickets: [ticket()],
        workspaces: [
          { branch: "main", section: "high!", current: true },
          { branch: "x", section: "High priority", repository: "web" },
        ],
      }),
    )
    expect(capture(["plan", "--input", input])).toContain('section="high!"')
    expect(
      capture(["plan", "--input", input, "--workspaces-repository", "web"]),
    ).toMatch(
      /^REPOSITORY "web" path=none config=this base=default reason=.*\nSTART .* section="High priority"/,
    )
  })

  it("says what a workspace's name becomes from its issue", () => {
    // Its own repo, so a personal config in this checkout's git dir (a
    // `tickets.workspaceName` template, say) doesn't change the name.
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "work-")))
    execFileSync("git", ["init", "-q"], { cwd: dir })
    fs.mkdirSync(path.join(dir, ".agent-flows"))
    fs.writeFileSync(
      path.join(dir, ".agent-flows/config.json"),
      JSON.stringify({ version: 7, repo: { baseBranch: "main" } }),
    )
    const name = () => {
      vi.spyOn(process, "cwd").mockReturnValue(dir)
      return capture(["name", "--input", input])
    }
    const input = path.join(dir, "name.json")
    fs.writeFileSync(
      input,
      JSON.stringify({
        ticket: ticket({ title: "Fix login" }),
        workspace: { name: "ENG-12: Fix it", section: null },
      }),
    )
    expect(name()).toBe(
      'RENAME name="ENG-12: Fix login" from="ENG-12: Fix it" section=keep',
    )
    fs.writeFileSync(input, JSON.stringify({ ticket: ticket() }))
    name()
    expect(process.exitCode).toBe(2)
  })

  it("moves this workspace's section only with sync.moveWorkspaceSection", () => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "work-")))
    execFileSync("git", ["init", "-q"], { cwd: dir })
    fs.mkdirSync(path.join(dir, ".agent-flows"))
    const input = path.join(dir, "name.json")
    fs.writeFileSync(
      input,
      JSON.stringify({
        ticket: ticket({ title: "Fix login" }),
        workspace: { name: "ENG-12: Fix login", section: "low" },
      }),
    )
    const withConfig = (sync?: object) => {
      fs.writeFileSync(
        path.join(dir, ".agent-flows/config.json"),
        JSON.stringify({ version: 7, repo: { baseBranch: "main" }, sync }),
      )
      vi.spyOn(process, "cwd").mockReturnValue(dir)
      return capture(["name", "--input", input])
    }
    const keep = 'KEEP name="ENG-12: Fix login"'
    expect(withConfig()).toBe(keep)
    expect(withConfig({ moveWorkspaceSection: false })).toBe(keep)
    expect(withConfig({ moveWorkspaceSection: true })).toContain(
      'section="high"',
    )
    const given = JSON.parse(fs.readFileSync(input, "utf8"))
    fs.writeFileSync(
      input,
      JSON.stringify({ ...given, sections: ["low", "High priority"] }),
    )
    expect(withConfig({ moveWorkspaceSection: true })).toContain(
      'section="High priority"',
    )
  })

  it("names every workspace by its own repository's config, earlier templates included", () => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "work-")))
    const repo = (name: string, templates: string[]) => {
      const root = path.join(dir, name)
      const git = (...args: string[]) =>
        execFileSync(
          "git",
          ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
          { cwd: root, stdio: "pipe" },
        )
      fs.mkdirSync(path.join(root, ".agent-flows"), { recursive: true })
      git("init", "-q")
      for (const workspaceName of templates) {
        fs.writeFileSync(
          path.join(root, ".agent-flows/config.json"),
          JSON.stringify({
            version: 7,
            repo: { baseBranch: "main" },
            tickets: { workspaceName },
          }),
        )
        git("add", "-A")
        git("commit", "-qm", workspaceName)
      }
      return root
    }
    const web = repo("web", ["{id} {title}", "{id} [{priority}] {title}"])
    const api = repo("api", ["{title} ({id})"])
    expect(earlierTemplates(web, "{id} [{priority}] {title}")).toEqual([
      "{id} {title}",
      "{id}: {title}",
    ])
    // What sync recorded for a branch that doesn't name its issue.
    const state = path.join(api, ".git/agent-flows/sync")
    fs.mkdirSync(state, { recursive: true })
    fs.writeFileSync(path.join(state, "spike.json"), '{"issue":"ENG-12"}')

    const input = path.join(dir, "names.json")
    const row = (id: string, name: string, more: Partial<Workspace> = {}) => ({
      integration: "superset",
      id,
      name,
      ...more,
    })
    fs.writeFileSync(
      input,
      JSON.stringify({
        keys: ["ENG"],
        workspaces: [
          row("a", "ENG-12 Old", { section: "Low" }),
          row("a", "ENG-12 Old", { section: "Low" }),
          row("b", "Old (ENG-12)", { repository: "api", branch: "spike" }),
          row("c", "ENG-12 Old", { repository: "web-again" }),
          row("d", "ENG-12 Old", { repository: "gone" }),
        ],
        repositories: [
          { name: "web", path: web, remote: "h/o/web", current: true },
          { name: "web-again", path: "/nowhere", remote: "h/o/web" },
          { name: "api", path: api, remote: "h/o/api" },
        ],
        tickets: [ticket({ title: "Fix login" })],
      }),
    )
    vi.spyOn(process, "cwd").mockReturnValue(web)
    const every = (command: string, ...flags: string[]) => {
      vi.spyOn(process, "cwd").mockReturnValue(web)
      const write = vi
        .spyOn(process.stdout, "write")
        .mockImplementation(() => true)
      main([command, "--input", input, ...flags])
      const out = JSON.parse(write.mock.calls.map((c) => c[0]).join(""))
      vi.restoreAllMocks()
      return out
    }
    const here = every("names")
    expect(here.elsewhere).toBe(2)
    expect(here.rename.map((r: { id: string }) => r.id)).toEqual(["a", "c"])
    expect(here.rename[0].name).toBe("ENG-12 [High] Fix login")
    expect(every("sections").move).toEqual([
      {
        integration: "superset",
        id: "a",
        issue: "ENG-12",
        name: "ENG-12 Old",
        from: "Low",
        section: "High",
      },
    ])
    const all = every("names", "--all-repositories")
    expect(
      all.rename.map((r: { id: string; name: string }) => [r.id, r.name]),
    ).toEqual([
      ["a", "ENG-12 [High] Fix login"],
      ["b", "Fix login (ENG-12)"],
      ["c", "ENG-12 [High] Fix login"],
      ["d", "ENG-12 [High] Fix login"],
    ])
    expect(all.elsewhere).toBe(0)
    expect(all.borrowed).toEqual([
      {
        repository: "gone",
        reason: "its checkout isn't one the integration lists",
      },
    ])
  })

  it("adds a branch line to a description file in place", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "work-"))
    const file = path.join(dir, "description.md")
    fs.writeFileSync(file, "The work.")
    expect(
      capture(["branch-line", "--description", file, "--branch", "b"]),
    ).toBe(`ADDED ${file}`)
    expect(fs.readFileSync(file, "utf8")).toBe("> Branch: `b`\n\nThe work.\n")
    expect(
      capture(["branch-line", "--description", file, "--branch", "b"]),
    ).toBe("UNCHANGED")
  })

  it("writes a document link the MCP showed as a tag back as the link", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "work-"))
    const file = path.join(dir, "description.md")
    fs.writeFileSync(
      file,
      '> Planning: <document id="d1" label="Plan" href="https://l/d/1" />\n\nThe work.',
    )
    capture(["branch-line", "--description", file, "--branch", "b"])
    expect(fs.readFileSync(file, "utf8")).toBe(
      "> Branch: `b`\n> Planning: [Plan](https://l/d/1)\n\nThe work.\n",
    )
  })

  it("names sections and TICKET lines after the config's tickets.ranks", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "work-"))
    execFileSync("git", ["-C", dir, "init", "-q", "-b", "main"])
    fs.mkdirSync(path.join(dir, ".agent-flows"))
    fs.writeFileSync(
      path.join(dir, ".agent-flows", "config.json"),
      JSON.stringify({
        version: 2,
        repo: { baseBranch: "main" },
        tickets: { ranks: ["Urgent", "P0", "P1", "P2", "Audit"] },
      }),
    )
    const issue = (id: string, priority: string) => ({
      id,
      title: id,
      url: `https://tracker/${id}`,
      priority,
    })
    fs.writeFileSync(
      path.join(dir, "issues.json"),
      JSON.stringify({
        issues: [issue("ENG-1", "high"), issue("ENG-2", "medium")],
      }),
    )
    fs.writeFileSync(
      path.join(dir, "start.json"),
      JSON.stringify({ tickets: [ticket({ priority: "high" })] }),
    )
    const cli = (args: string[]) =>
      execFileSync(
        "node",
        [path.join(import.meta.dirname, "work.ts"), ...args],
        { cwd: dir, encoding: "utf8" },
      )
    expect(cli(["list", "--input", "issues.json", "--priority", "p1"])).toBe(
      'TICKET ENG-2 "P1" due=none filed=unknown "ENG-2" https://tracker/ENG-2\nCOUNT 1\nTOTAL 2\n',
    )
    expect(cli(["plan", "--input", "start.json"])).toContain('section="P0"')
    // --ranks still wins over the config.
    expect(
      cli([
        "plan",
        "--input",
        "start.json",
        "--ranks",
        "Now,Next,Soon,Later,Someday",
      ]),
    ).toContain('section="Next"')
  })

  it("orders the queue by the config's tickets.queueOrder", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "work-"))
    execFileSync("git", ["-C", dir, "init", "-q", "-b", "main"])
    fs.mkdirSync(path.join(dir, ".agent-flows"))
    fs.writeFileSync(
      path.join(dir, ".agent-flows", "config.json"),
      JSON.stringify({
        version: 2,
        repo: { baseBranch: "main" },
        tickets: { queueOrder: ["earliest-due", "most-urgent"] },
      }),
    )
    fs.writeFileSync(
      path.join(dir, "issues.json"),
      JSON.stringify({
        issues: [
          assigned("ENG-1", { priority: "urgent" }),
          assigned("ENG-2", { priority: "low", dueDate: "2026-11-01" }),
        ],
      }),
    )
    const out = execFileSync(
      "node",
      [
        path.join(import.meta.dirname, "work.ts"),
        "list",
        "--input",
        "issues.json",
      ],
      { cwd: dir, encoding: "utf8" },
    )
    expect(out.split("\n").map((line) => line.split(" ")[1])).toEqual([
      "ENG-2",
      "ENG-1",
      "2",
      "2",
      undefined,
    ])
  })

  it("ends each TICKET line with the repository its work lands in", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "work-"))
    execFileSync("git", ["-C", dir, "init", "-q", "-b", "main"])
    fs.mkdirSync(path.join(dir, ".agent-flows"))
    fs.writeFileSync(
      path.join(dir, ".agent-flows", "config.json"),
      JSON.stringify({
        version: 2,
        repo: { baseBranch: "main" },
        tickets: { repositories: ["Scenarios=noah-server"] },
      }),
    )
    const issue = (id: string, extra: object = {}) => ({
      id,
      title: id,
      url: `https://tracker/${id}`,
      priority: "high",
      ...extra,
    })
    fs.writeFileSync(
      path.join(dir, "issues.json"),
      JSON.stringify({
        issues: [
          issue("ENG-1", { project: "Scenarios" }),
          issue("ENG-2", { description: "Lives in ai-assistant." }),
          issue("ENG-3"),
        ],
        repositories: [
          { name: "ai-assistant", path: null, current: true },
          { name: "noah-server", path: null },
        ],
      }),
    )
    const out = execFileSync(
      "node",
      [
        path.join(import.meta.dirname, "work.ts"),
        "list",
        "--input",
        "issues.json",
      ],
      { cwd: dir, encoding: "utf8" },
    )
    expect(out.split("\n").slice(0, 3)).toEqual([
      'TICKET ENG-1 "High" due=none filed=unknown "ENG-1" https://tracker/ENG-1 repo="noah-server" from=project',
      'TICKET ENG-2 "High" due=none filed=unknown "ENG-2" https://tracker/ENG-2 repo="ai-assistant" from=named here',
      'TICKET ENG-3 "High" due=none filed=unknown "ENG-3" https://tracker/ENG-3 repo=?',
    ])
  })

  it("exits 2 on bad arguments", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "work-"))
    const input = path.join(dir, "issues.json")
    fs.writeFileSync(input, JSON.stringify({ issues: [] }))
    capture(["list", "--input", input, "--priority", "p9"])
    expect(process.exitCode).toBe(2)
    process.exitCode = undefined
    capture(["plan", "--input", input, "--section", "x", "--no-section"])
    expect(process.exitCode).toBe(2)
  })
})

describe("the open lock", () => {
  let dir: string
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
    process.exitCode = undefined
  })

  it("lets one holder in at a time, and the next in once it's released", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "lock-"))
    const lock = path.join(dir, "locks", "open.lock")
    const first = takeLock(lock, 0)
    expect(first).toBeDefined()
    expect(takeLock(lock, 0)).toBeUndefined()
    expect(releaseLock(lock, "someone else")).toBe(false)
    expect(releaseLock(lock, first as string)).toBe(true)
    expect(takeLock(lock, 0)).toBeDefined()
  })

  it("takes over a lock left by a run that died", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "lock-"))
    const lock = path.join(dir, "open.lock")
    expect(takeLock(lock, 0)).toBeDefined()
    const later = () => Date.now() + 11 * 60 * 1000
    expect(takeLock(lock, 0, { now: later })).toBeDefined()
  })

  it("never lets two starts running side by side hold it at once", async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "lock-"))
    execFileSync("git", ["init", "-q"], { cwd: dir })
    const log = path.join(dir, "log")
    const work = path.join(import.meta.dirname, "work.ts")
    // Each holds the lock for a moment, logging when it goes in and out.
    const script = `
      set -e
      token=$(node "${work}" lock --wait 30 | sed 's/^LOCKED //')
      echo in >> "${log}"
      sleep 0.2
      echo out >> "${log}"
      node "${work}" unlock --token "$token"
    `
    const runs = Array.from(
      { length: 4 },
      () =>
        new Promise<number | null>((resolve) =>
          spawn("sh", ["-c", script], { cwd: dir }).on("exit", resolve),
        ),
    )
    expect(await Promise.all(runs)).toEqual([0, 0, 0, 0])
    expect(fs.readFileSync(log, "utf8")).toBe("in\nout\n".repeat(4))
  }, 30000)

  it("prints BUSY when it's held past --wait, and NOT-HELD for a stale token", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "lock-"))
    execFileSync("git", ["init", "-q"], { cwd: dir })
    const cli = (args: string[]) => {
      try {
        return execFileSync(
          "node",
          [path.join(import.meta.dirname, "work.ts"), ...args],
          { cwd: dir, encoding: "utf8" },
        )
      } catch (error) {
        const failed = error as { status: number; stdout: string }
        return `${failed.status} ${failed.stdout}`
      }
    }
    const token = cli(["lock"])
      .trim()
      .replace(/^LOCKED /, "")
    expect(cli(["lock", "--wait", "0"])).toBe("1 BUSY after 0s\n")
    expect(cli(["unlock", "--token", "nope"])).toBe("NOT-HELD\n")
    expect(cli(["unlock", "--token", token])).toBe("UNLOCKED\n")
    expect(cli(["unlock", "--token", token])).toBe("NOT-HELD\n")
  })
})

describe("a teammate's pull request", () => {
  const pull = (overrides: Partial<Pull> = {}): Pull => ({
    number: 31,
    url: "https://host/acme/web/pull/31",
    title: "Fix the login redirect",
    state: "open",
    draft: false,
    review: "approved",
    updatedAt: "2026-12-20T10:00:00Z",
    head: "alice/eng-12-fix-the-login-redirect",
    fork: false,
    author: "alice",
    commits: [{ login: "alice", email: "alice@acme.dev", name: "Alice" }],
    ...overrides,
  })
  const me = { login: "sam", emails: ["sam@acme.dev"] }
  const withPull = (p: Pull = pull(), overrides: Partial<Assigned> = {}) =>
    assigned("ENG-12", {
      pullRequests: [p.url ?? ""],
      pulls: [p],
      ...overrides,
    })

  it("is the person's when they opened it or authored a commit, by login or email", () => {
    expect(isMine(pull(), me)).toBe(false)
    expect(isMine(pull({ author: "Sam" }), me)).toBe(true)
    expect(
      isMine(
        pull({ commits: [{ login: null, email: "SAM@acme.dev", name: "S" }] }),
        me,
      ),
    ).toBe(true)
    expect(isMine(pull({ commits: [{ login: "sam", email: null }] }), me)).toBe(
      true,
    )
  })

  it("lists an issue whose pull requests are all a teammate's, only when asked", () => {
    const issues = [withPull(), assigned("ENG-5")]
    expect(queue(issues, []).map((i) => i.id)).toEqual(["ENG-5"])
    expect(
      queue(issues, [], undefined, { teammatePrs: true, me }).map((i) => i.id),
    ).toEqual(["ENG-12", "ENG-5"])
  })

  it("keeps out the person's own work in flight, and what it can't tell", () => {
    const keptOut = (issue: Assigned, who: typeof me | undefined) =>
      queue([issue], [], undefined, { teammatePrs: true, me: who }).length === 0
    // A commit of theirs on it.
    expect(
      keptOut(
        withPull(
          pull({
            commits: [
              { login: "alice", email: "alice@acme.dev" },
              { login: null, email: "sam@acme.dev" },
            ],
          }),
        ),
        me,
      ),
    ).toBe(true)
    // A workspace of theirs on its branch.
    expect(
      queue([withPull()], [{ branch: pull().head }], undefined, {
        teammatePrs: true,
        me,
      }),
    ).toEqual([])
    // One of two pull requests unread.
    expect(
      keptOut(
        withPull(pull(), { pullRequests: ["a", "b"], pulls: [pull()] }),
        me,
      ),
    ).toBe(true)
    // No one to compare with.
    expect(keptOut(withPull(), undefined)).toBe(true)
    expect(keptOut(withPull(), { login: "", emails: [] })).toBe(true)
    expect(teammatePulls(withPull(), me, [])).toEqual([pull()])
  })

  it("says where it stands and whether work can go off it", () => {
    expect(pullState(pull())).toBe("approved")
    expect(pullState(pull({ draft: true }))).toBe("draft")
    expect(pullState(pull({ review: "pending" }))).toBe("open")
    expect(pullState(pull({ state: "merged" }))).toBe("merged")
    expect(workOff(pull())).toBe("yes")
    expect(workOff(pull({ fork: true }))).toBe("fork")
    expect(workOff(pull({ state: "closed" }))).toBe("closed")
    expect(workOff(pull({ state: "merged", fork: true }))).toBe("merged")
    expect(describePull("ENG-12", pull({ draft: true }))).toBe(
      'PR ENG-12 #31 state=draft work-off=yes author="alice" updated=2026-12-20 head=alice/eng-12-fix-the-login-redirect "Fix the login redirect" https://host/acme/web/pull/31',
    )
  })

  it("stacks on their branch by default, or pushes to it when told", () => {
    const stacked = planStart(ticket(), [], { section: null, pull: pull() })
    // Theirs ends the same way, so a prefix could make the two one branch.
    expect(stacked).toMatchObject({
      action: "start",
      branch: "eng-12-fix-the-login-redirect-stacked",
      exact: false,
      pullBranch: "stack",
    })
    expect(describeStart(stacked)).toContain(
      "pr=31 pr-branch=stack pr-head=alice/eng-12-fix-the-login-redirect",
    )
    const pushed = planStart(ticket(), [], {
      section: null,
      pull: pull(),
      pullBranch: "push",
    })
    expect(pushed).toMatchObject({
      action: "start",
      branch: "alice/eng-12-fix-the-login-redirect",
      exact: true,
    })
    // A workspace already on their branch is that work.
    expect(
      planStart(ticket(), [{ name: "w", branch: pull().head }], {
        pull: pull(),
        pullBranch: "push",
      }).action,
    ).toBe("exists")
  })

  it("never stacks on a branch that could be taken for theirs", () => {
    // Their sync wrote their branch into the issue's branch line.
    const anchored = ticket({
      description: "> Branch: `alice/eng-12-fix-the-login-redirect`\n\nBody",
    })
    expect(branchOffPull(anchored, pull(), "stack").branch).toBe(
      "eng-12-fix-the-login-redirect-stacked",
    )
    expect(
      branchOffPull(ticket({ branchName: null }), pull({ head: "x" }), "stack"),
    ).toEqual({ branch: "eng-12-fix-the-login-redirect", exact: false })
  })

  it("refuses a merged, closed, or fork's pull request", () => {
    for (const [p, reason] of [
      [pull({ state: "merged" }), "pr-merged #31"],
      [pull({ state: "closed" }), "pr-closed #31"],
      [pull({ fork: true }), "pr-fork #31"],
    ] as const) {
      expect(planStart(ticket(), [], { pull: p })).toEqual({
        action: "skip",
        id: "ENG-12",
        reason,
      })
    }
  })

  it("tells the agent whose pull request it continues, and to read it first", () => {
    const stacked = agentPrompt(ticket({ description: "Body" }), pull())
    expect(stacked).toContain(
      'This continues pull request #31 "Fix the login redirect" (https://host/acme/web/pull/31), opened by alice and worked on only by other people so far, not by you.',
    )
    expect(stacked).toContain(
      "onto alice/eng-12-fix-the-login-redirect rather than the base branch",
    )
    expect(stacked).toContain(
      "read the pull request's description, its review comments and unresolved threads, and its CI checks",
    )
    expect(stacked).toMatch(/not by you\..*\n\nBody\n$/s)
    expect(agentPrompt(ticket(), pull(), "push")).toContain(
      "every commit you push lands in alice's pull request",
    )
  })

  describe("through work.ts", () => {
    let dir: string
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

    function setUp(tickets: object = {}): (args: string[]) => string {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "work-pr-"))
      execFileSync("git", ["-C", dir, "init", "-q", "-b", "main"])
      execFileSync("git", ["-C", dir, "config", "user.email", "sam@acme.dev"])
      execFileSync("git", ["-C", dir, "config", "user.name", "Sam"])
      fs.mkdirSync(path.join(dir, ".agent-flows"))
      fs.writeFileSync(
        path.join(dir, ".agent-flows", "config.json"),
        JSON.stringify({ version: 2, repo: { baseBranch: "main" }, tickets }),
      )
      return (args) => {
        const result = spawnSync(
          "node",
          [path.join(import.meta.dirname, "work.ts"), ...args],
          { cwd: dir, encoding: "utf8" },
        )
        return result.status === 0
          ? result.stdout
          : `exit ${result.status}: ${result.stderr}`
      }
    }

    const issues = (mine: boolean) => ({
      issues: [
        withPull(
          mine
            ? pull({ commits: [{ login: null, email: "sam@acme.dev" }] })
            : pull(),
        ),
      ],
      me: { login: "sam", emails: [] },
    })

    it("lists the issue with its PR line, unless the config or a flag says not to", () => {
      let cli = setUp()
      fs.writeFileSync(
        path.join(dir, "issues.json"),
        JSON.stringify(issues(false)),
      )
      expect(cli(["list", "--input", "issues.json"])).toBe(
        [
          'TICKET ENG-12 "Medium" due=none filed=unknown "ENG-12" https://tracker/ENG-12',
          'PR ENG-12 #31 state=approved work-off=yes author="alice" updated=2026-12-20 head=alice/eng-12-fix-the-login-redirect "Fix the login redirect" https://host/acme/web/pull/31',
          "COUNT 1",
          "TOTAL 1",
          "",
        ].join("\n"),
      )
      expect(cli(["list", "--input", "issues.json", "--no-teammate-prs"])).toBe(
        "COUNT 0\nTOTAL 0\n",
      )
      // A commit made with this checkout's git email is the person's.
      fs.writeFileSync(
        path.join(dir, "issues.json"),
        JSON.stringify(issues(true)),
      )
      expect(cli(["list", "--input", "issues.json"])).toBe("COUNT 0\nTOTAL 0\n")
      fs.rmSync(dir, { recursive: true, force: true })
      cli = setUp({ queueTeammatePrs: false })
      fs.writeFileSync(
        path.join(dir, "issues.json"),
        JSON.stringify(issues(false)),
      )
      expect(cli(["list", "--input", "issues.json"])).toBe("COUNT 0\nTOTAL 0\n")
    })

    it("counts their branch as the person's when a local copy has unpushed commits", () => {
      const cli = setUp()
      const git = (...args: string[]) =>
        execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" })
      const head = pull().head ?? ""
      // Their branch, fetched from origin: nothing of the person's on it.
      const origin = `${dir}-origin.git`
      execFileSync("git", ["init", "-q", "--bare", origin])
      git("commit", "-q", "--allow-empty", "-m", "init")
      git("remote", "add", "origin", origin)
      git("branch", head)
      git("push", "-q", "origin", "main", head)
      fs.writeFileSync(
        path.join(dir, "issues.json"),
        JSON.stringify(issues(false)),
      )
      expect(cli(["list", "--input", "issues.json"])).toContain("\nPR ENG-12")
      // A commit on it that no remote has, with nothing checked out on it.
      git("checkout", "-q", head)
      git("commit", "-q", "--allow-empty", "-m", "mine")
      git("checkout", "-q", "main")
      expect(cli(["list", "--input", "issues.json"])).toBe("COUNT 0\nTOTAL 0\n")
      // start-work offers it no more than the queue does.
      fs.writeFileSync(
        path.join(dir, "start.json"),
        JSON.stringify({
          tickets: [ticket({ pullRequests: ["u"], pulls: [pull()] })],
          me: { login: "sam" },
        }),
      )
      expect(
        cli(["plan", "--input", "start.json", "--no-section"]),
      ).not.toContain("\nPR ")
      fs.rmSync(origin, { recursive: true, force: true })
    })

    it("counts a git worktree of another repository with a checkout here", () => {
      const cli = setUp()
      const other = `${dir}-web`
      execFileSync("git", ["init", "-q", "-b", "main", other])
      execFileSync("git", [
        "-C",
        other,
        "-c",
        "user.name=Sam",
        "-c",
        "user.email=sam@acme.dev",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "init",
      ])
      const input = (worktree: boolean) => {
        if (worktree) {
          execFileSync("git", [
            "-C",
            other,
            "worktree",
            "add",
            "-q",
            "-b",
            pull().head ?? "",
            `${other}-wt`,
          ])
        }
        fs.writeFileSync(
          path.join(dir, "issues.json"),
          JSON.stringify({
            ...issues(false),
            repositories: [
              { name: "here", path: dir, current: true },
              { name: "web", path: other, current: false },
            ],
          }),
        )
        return cli(["list", "--input", "issues.json"])
      }
      try {
        expect(input(false)).toContain("\nPR ENG-12")
        expect(input(true)).toBe("COUNT 0\nTOTAL 0\n")
      } finally {
        for (const at of [other, `${other}-wt`]) {
          fs.rmSync(at, { recursive: true, force: true })
        }
      }
    })

    it("plans work off the pull request, by the config's tickets.teammatePrBranch", () => {
      const cli = setUp({ teammatePrBranch: "push" })
      fs.writeFileSync(
        path.join(dir, "start.json"),
        JSON.stringify({
          tickets: [
            ticket({ pullRequests: [pull().url ?? ""], pulls: [pull()] }),
          ],
          me: { login: "sam" },
        }),
      )
      // Without --pr, the START is fresh and the pull request is offered.
      const fresh = cli(["plan", "--input", "start.json", "--no-section"])
      expect(fresh).toMatch(
        /^START ENG-12 .* branch=eng-12-fix-the-login-redirect exact=no /,
      )
      expect(fresh).toContain("\nPR ENG-12 #31 state=approved work-off=yes")
      const pushed = cli([
        "plan",
        "--input",
        "start.json",
        "--no-section",
        "--pr",
        "31",
      ])
      expect(pushed).toContain(
        "branch=alice/eng-12-fix-the-login-redirect exact=yes section=none state=move pr=31 pr-branch=push pr-head=alice/eng-12-fix-the-login-redirect",
      )
      expect(pushed).not.toContain("\nPR ")
      expect(
        fs.readFileSync(path.join(dir, "prompts", "ENG-12.md"), "utf8"),
      ).toContain("lands in alice's pull request")
      expect(
        cli([
          "plan",
          "--input",
          "start.json",
          "--pr",
          "#31",
          "--pr-branch",
          "stack",
        ]),
      ).toContain("pr-branch=stack")
      expect(cli(["plan", "--input", "start.json", "--pr", "7"])).toMatch(
        /^exit 2: .*#7 isn't in ENG-12's "pulls"/,
      )
      expect(
        cli([
          "plan",
          "--input",
          "start.json",
          "--pr",
          "31",
          "--pr-branch",
          "x",
        ]),
      ).toMatch(/^exit 2: .*--pr-branch takes/)
      expect(
        cli(["plan", "--input", "start.json", "--pr-branch", "push"]),
      ).toMatch(/^exit 2: .*--pr-branch goes with --pr/)
    })
  })
})
