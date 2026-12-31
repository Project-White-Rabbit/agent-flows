import { describe, expect, it } from "vitest"
import { knownPaths } from "../commands/configure.ts"
import { findCapability } from "../config/integrations.ts"
import { auditFlow } from "./audit.ts"
import { configureFlow } from "./configure.ts"
import { createTicketsFlow } from "./create-tickets.ts"
import { installPathCommand, renderFrontEnd } from "./front-end.ts"
import { DEV_FLOWS, renderBase, renderDevFlowsFrontEnd } from "./index.ts"
import { devKit, FLOW_CONTRACT, UNKNOWN_FLAGS } from "./kit.ts"
import { readyFlow } from "./ready.ts"
import { syncFlow } from "./sync.ts"

/** A flow's file, or a phase's reference given as `<flow>/references/<phase>`. */
function flowPath(id: string): string {
  return id.includes("/")
    ? `flows/claude/${id}.md`
    : `flows/claude/${id}/flow.md`
}

describe("every host", () => {
  const all = renderBase()
  const paths = (host: string) =>
    all
      .filter((f) => f.path.startsWith(`flows/${host}/`))
      .map((f) => f.path.slice(`flows/${host}/`.length))

  it("renders the same flow files for each host, with its own caller prefix", () => {
    for (const [host, prefix] of [
      ["cursor", "/<caller>-"],
      ["codex", "$<caller>:"],
      ["amp", "<caller>:"],
    ]) {
      expect(paths(host), host).toEqual(paths("claude"))
      const sync = all.find((f) => f.path === `flows/${host}/sync/flow.md`)
      expect(sync?.content, host).toContain(`# ${prefix}sync`)
      expect(sync?.content, host).not.toContain("/<caller>:")
    }
  })

  it("lists every flow for every host in the manifest", () => {
    const manifest = JSON.parse(
      all.find((f) => f.path === "flows/manifest.json")?.content ?? "{}",
    )
    expect(Object.keys(manifest.hosts)).toEqual([
      "claude",
      "cursor",
      "codex",
      "amp",
    ])
    for (const flows of Object.values(manifest.hosts)) {
      expect(flows).toEqual(manifest.hosts.claude)
    }
  })
})

describe("dev flows", () => {
  // The Claude Code base; the other hosts render the same flows (above).
  const files = renderBase().filter(
    (f) => f.target === "claude" || f.path === "flows/manifest.json",
  )
  const wrappers = renderDevFlowsFrontEnd()
  const wrapper = (id: string) =>
    wrappers.find((f) => f.path === `skills/${id}/SKILL.md`)?.content ?? ""

  it("gives no priority in an example of what the tracker returns", () => {
    // An agent copies a literal from such an example instead of reading the
    // issue: start-work named an urgent issue `P0` (high) that way.
    for (const id of ["start-work", "start-ticket-queue", "create-tickets"]) {
      const flow = files.find((f) => f.path === flowPath(id))?.content ?? ""
      expect(flow, id).toContain(
        `"priority": "<urgent, high, medium, low, or none>"`,
      )
      expect(flow, id).not.toMatch(/"(found|stage)": [^}]*"priority": "high"/)
    }
  })

  it("renders each flow's Claude Code skills", () => {
    expect(files.map((f) => f.path)).toEqual([
      "flows/claude/audit/flow.md",
      "flows/claude/audit/references/run.md",
      "flows/claude/cancel/flow.md",
      "flows/claude/cancel/references/run.md",
      "flows/claude/configure/flow.md",
      "flows/claude/create-tickets/flow.md",
      "flows/claude/create-tickets/references/confirm.md",
      "flows/claude/create-tickets/references/apply.md",
      "flows/claude/evaluate/flow.md",
      "flows/claude/evaluate/references/run.md",
      "flows/claude/finish/flow.md",
      "flows/claude/finish/references/run.md",
      "flows/claude/finish/references/cleanup.md",
      "flows/claude/preview/flow.md",
      "flows/claude/prototype/flow.md",
      "flows/claude/ready/flow.md",
      "flows/claude/ready/references/run.md",
      "flows/claude/server/flow.md",
      "flows/claude/start-ticket-queue/flow.md",
      "flows/claude/start-work/flow.md",
      "flows/claude/sync/flow.md",
      "flows/claude/sync/references/local.md",
      "flows/claude/sync/references/remote.md",
      "flows/claude/sync/references/workspace-names.md",
      "flows/claude/sync/references/workspace-sections.md",
      "flows/claude/sync/references/report.md",
      "flows/manifest.json",
    ])
  })

  it("wraps every base flow as a dev-flows skill that reads it as the caller", () => {
    expect(wrappers.map((f) => f.path)).toEqual(
      DEV_FLOWS.map((flow) => `skills/${flow.id}/SKILL.md`),
    )
    const sync = wrapper("sync")
    expect(sync).toMatch(/^---\ndescription: Commit, catch up/)
    expect(sync).toContain("# /dev-flows:sync")
    expect(sync).toContain(
      "Read `<that directory>/flows/claude/sync/flow.md` with the Read tool",
    )
    expect(sync).toContain("as the caller `dev-flows`")
    expect(sync).toContain("with these arguments: $ARGUMENTS")
    expect(sync).toContain(`When it isn't ${FLOW_CONTRACT}, stop`)
    expect(sync).toContain(installPathCommand())
    expect(sync).toContain(
      "write that directory in place of `$DEV_FLOWS_BASE` in every command",
    )
    for (const file of wrappers) {
      expect(file.content, file.path).not.toContain("{{")
    }
  })

  it("leaves out the flows a front end excludes, and only real ones", () => {
    const some = renderFrontEnd({
      plugin: "acme",
      marketplace: "acme-mkt",
      flows: DEV_FLOWS,
      exclude: ["sync", "ready"],
    })
    expect(some.map((f) => f.flowId)).not.toContain("sync")
    expect(some[0]?.content).toContain("claude plugin update acme@acme-mkt")
    expect(() =>
      renderFrontEnd({
        plugin: "acme",
        marketplace: "acme-mkt",
        flows: DEV_FLOWS,
        exclude: ["nope"],
      }),
    ).toThrow(/exclude names no flow: nope/)
  })

  it("lists every flow in the manifest with the contract", () => {
    const manifest = JSON.parse(
      files.find((f) => f.path === "flows/manifest.json")?.content ?? "{}",
    )
    expect(manifest.contract).toBe(FLOW_CONTRACT)
    expect(manifest.hosts.claude).toEqual(
      DEV_FLOWS.map((flow) => flow.id).sort(),
    )
  })

  it("names no plugin in the base's flows: commands are the caller's", () => {
    for (const file of files) {
      expect(file.content, file.path).not.toMatch(/\/dev-flows[:-]/)
      expect(file.content, file.path).not.toContain("$ARGUMENTS")
      expect(file.content, file.path).not.toContain("CLAUDE_PLUGIN_ROOT")
    }
  })

  it("falls back to an op's next variant when its way in fails, never twice for a write", () => {
    const users = files.filter((f) =>
      f.content.includes('configure.ts" integrations'),
    )
    expect(users.length).toBeGreaterThan(0)
    for (const file of users) {
      expect(file.content, file.path).toContain(
        "go on to the next variant the op lists",
      )
      expect(file.content, file.path).toContain(
        "whether the write landed anyway",
      )
    }
  })

  it("asks configure for a token only when an adapter needs the API, not for CLI adapters", () => {
    const configure = files.find(
      (f) => f.path === "flows/claude/configure/flow.md",
    )?.content as string
    const row = (path: string) =>
      configure.split("\n").find((line) => line.startsWith(`| \`${path}\``))
    // GitHub's adapters all run through `gh`; Linear's call its API.
    expect(row("integrations.github")).toContain("CLI adapters (`checks`")
    expect(row("integrations.github")).not.toContain("API adapters")
    expect(row("integrations.linear")).toContain("API adapters (`findIssue`")
    expect(configure).toContain(
      "either the table lists API adapters for it (they need the token)",
    )
    expect(configure).toContain("don't ask for a token as a backup")
  })

  it("runs commands from the installed plugin root", () => {
    for (const file of files.filter((f) => f.content.includes("node "))) {
      expect(file.content).toContain('node "$DEV_FLOWS_BASE/src/commands/')
    }
  })

  it("only reads config paths that exist", () => {
    const known = knownPaths()
    const reads = files.flatMap((f) =>
      [...f.content.matchAll(/configure\.ts" get ((?:[\w.]+ ?)+)/g)].flatMap(
        (m) => m[1].trim().split(" "),
      ),
    )
    expect(reads).toContain("repo.baseBranch")
    for (const path of reads) {
      expect(known.has(path), path).toBe(true)
    }
  })

  it("only asks for capabilities that exist, never a vendor", () => {
    const asks = files.flatMap((f) =>
      [
        ...f.content.matchAll(/configure\.ts" integrations ((?:\w+ ?)+)/g),
      ].flatMap((m) => m[1].trim().split(" ")),
    )
    expect(asks).toEqual(
      expect.arrayContaining([
        "sourceControl",
        "stacking",
        "issueTracker",
        "errorTracking",
        "sessions",
        "workspaces",
      ]),
    )
    for (const id of asks) {
      expect(findCapability(id), id).toBeDefined()
    }
    const vendorFree = files.filter((f) => !f.path.includes("configure"))
    for (const file of vendorFree) {
      expect(file.content, file.path).not.toMatch(
        /\b(gh|glab|gt|superset|conductor|orca) |GitHub|GitLab|Graphite|Linear|Jira|Sentry|Lore|Superset|Conductor|Orca/,
      )
    }
  })

  it("only calls ops the capabilities declare", () => {
    const ops = new Set(
      [
        "sourceControl",
        "stacking",
        "issueTracker",
        "errorTracking",
        "sessions",
        "workspaces",
        "codeReview",
        "deployments",
        "browser",
        "design",
      ].flatMap((id) => Object.keys(findCapability(id)?.ops ?? {})),
    )
    const flows = files.filter((f) => !f.path.includes("configure"))
    const named = flows.flatMap((f) =>
      [...f.content.matchAll(/`(\w+)` op/g)].map((m) => m[1]),
    )
    expect(named).toEqual(
      expect.arrayContaining([
        "prCreate",
        "searchIssues",
        "shareSession",
        "createIssue",
        "linkBlocked",
        "getIssue",
        "assignedIssues",
        "updateIssue",
        "workspaces",
        "createWorkspace",
        "prReady",
        "checks",
        "checkLog",
        "reviewThreads",
        "resolveThread",
        "requestReview",
        "reviewResult",
        "mergeCommit",
        "deployment",
        "openUrl",
        "styleGuide",
        "showMockup",
      ]),
    )
    for (const op of named) {
      expect(ops.has(op), op).toBe(true)
    }
  })

  it("routes sync through the survey's gate to the report", () => {
    expect(devKit.describeFlow(syncFlow)).toMatchInlineSnapshot(`
      "Flow: sync ({{cmd}}sync)
      Default mode: default
      Entries:
        default → main/survey
        local → main/survey
        remote → main/survey
        workspace-names → workspace-names/workspace-names
        workspace-sections → workspace-sections/workspace-sections
        help → main/help

      Phase: main
        main/help [action]
          default → <end>
          local → <end>
          remote → <end>
          workspace-names → <end>
          workspace-sections → <end>
          help → <end>
        main/survey [action]
          default → local/local-git
          local → local/local-git
          remote → remote/remote-writes
          workspace-names → <end>
          workspace-sections → <end>
          help → <end>
      Phase: local
        local/local-git [action]
          default → remote/remote-writes
          local → report/report
          remote → <end>
          workspace-names → <end>
          workspace-sections → <end>
          help → <end>
      Phase: remote
        remote/remote-writes [action]
          default → report/report
          local → report/report
          remote → report/report
          workspace-names → report/report
          workspace-sections → report/report
          help → report/report
      Phase: workspace-names
        workspace-names/workspace-names [action]
          default → <end>
          local → <end>
          remote → <end>
          workspace-names → <end>
          workspace-sections → <end>
          help → <end>
      Phase: workspace-sections
        workspace-sections/workspace-sections [action]
          default → <end>
          local → <end>
          remote → <end>
          workspace-names → <end>
          workspace-sections → <end>
          help → <end>
      Phase: report
        report/report [action]
          default → <end>
          local → <end>
          remote → <end>
          workspace-names → <end>
          workspace-sections → <end>
          help → <end>"
    `)
  })

  it("changes one thing about every workspace per sync workspace mode", () => {
    const reference = (mode: string) =>
      files.find((f) => f.path === `flows/claude/sync/references/${mode}.md`)
        ?.content ?? ""
    const names = reference("workspace-names")
    const sections = reference("workspace-sections")
    expect(names).toContain(
      'work.ts" names --input <dir>/workspaces.json [--all-repositories]',
    )
    expect(names).toContain("with `<id>` and `<name>`, and no `<section>`")
    expect(sections).toContain(
      'work.ts" sections --input <dir>/workspaces.json [--all-repositories]',
    )
    expect(sections).toContain("`<name>` its name as it is, and `<section>`")
    expect(sections).toContain(
      "the ones in no section whose issue has a priority",
    )
    expect(sections).toContain("leave `section` out of its row, never `null`")
    expect(sections).toContain("the ones that were in no section as two groups")
    for (const text of [names, sections]) {
      expect(text).toContain("With `--dry-run`, stop here")
      expect(text).toContain("Without `--yes`, ask")
      expect(text).toContain("the `renameWorkspace` op")
      // Issue titles reach a shell: single quotes, with `'` escaped.
      expect(text).toContain("(each `'` in it as `'\\''`)")
      // Never the branch's own sync, which commits and pushes.
      expect(text).not.toContain("sync.ts")
      expect(text).not.toMatch(/"priority": "(urgent|high|medium|low|none)"/)
    }
  })

  it("stops create-tickets' match mode before it can confirm or file", () => {
    expect(devKit.describeFlow(createTicketsFlow)).toMatchInlineSnapshot(`
      "Flow: create-tickets ({{cmd}}create-tickets)
      Default mode: default
      Entries:
        default → main/read
        match → main/read
        help → main/help

      Phase: main
        main/help [action]
          default → <end>
          match → <end>
          help → <end>
        main/read [action]
          default → main/draft
          match → main/draft
          help → main/draft
        main/draft [action]
          default → main/match
          match → main/match
          help → main/match
        main/match [action]
          default → confirm/confirm
          match → <end>
          help → <end>
      Phase: confirm
        confirm/confirm [action]
          default → apply/apply
          match → apply/apply
          help → apply/apply
      Phase: apply
        apply/apply [action]
          default → <end>
          match → <end>
          help → <end>"
    `)
  })

  it("finds sync's issue through create-tickets' match mode", () => {
    const sync = files.find((f) => f.path === "flows/claude/sync/flow.md")
    expect(sync?.content).toContain(
      "run the create-tickets flow (read `$DEV_FLOWS_BASE/flows/claude/create-tickets/flow.md` and follow it, with the same caller, so its commands are `/<caller>:<name>` too) with `match --branch <branch>",
    )
    const matched = files.find(
      (f) => f.path === "flows/claude/create-tickets/flow.md",
    )
    for (const line of [
      "match <ID>",
      "sub-issue of <ID>",
      "new",
      "closed:",
      "also tracked:",
      "search skipped",
    ]) {
      expect(matched?.content).toContain(line)
    }
  })

  it("links the issue by its bare id and keeps a closed issue closed", () => {
    const remote = files.find(
      (f) => f.path === "flows/claude/sync/references/remote.md",
    )
    expect(remote?.content).toContain(
      "> Issue: [<ID>](<issue URL>) <issue title>",
    )
    expect(remote?.content).toContain("**A closed issue stays closed.**")
    expect(remote?.content).toContain("Only an explicit yes passes `workState`")
  })

  it("picks the PR's issue link form from finish.issueOnMerge", () => {
    const main =
      files.find((f) => f.path === "flows/claude/sync/flow.md")?.content ?? ""
    const remote =
      files.find((f) => f.path === "flows/claude/sync/references/remote.md")
        ?.content ?? ""
    expect(main).toMatch(/configure\.ts" get finish\.issueOnMerge --optional/)
    expect(main).toContain("(`null` reads as `close`)")
    // close (or unset) and tracker: the closing form at track
    expect(remote).toContain(
      "the closing form for an entry at `track` (merging closes the issue even if sync doesn't run again), the linking-only form at `link`",
    )
    // leave: the linking-only form at track, with sync's own issue writes kept
    expect(remote).toContain(
      "With `<issueOnMerge>` `leave`, write the linking-only form at `track` too",
    )
    expect(remote).toContain(
      "sync still files and updates the issue itself in 3b and 3d",
    )
  })

  it("leaves the issue to sync's close-out only with finish.issueOnMerge close", () => {
    const run =
      files.find((f) => f.path === "flows/claude/finish/references/run.md")
        ?.content ?? ""
    expect(run).toContain(
      "`--leave-issue` when `<issueOnMerge>` is `tracker` or `leave`",
    )
  })

  it("skips what cancel has nothing to act on, still tears down, and never undoes a done issue", () => {
    const run =
      files.find((f) => f.path === "flows/claude/cancel/references/run.md")
        ?.content ?? ""
    expect(wrapper("cancel")).toContain(
      "cancel its issue (never one already done)",
    )
    expect(run).toContain("Running the teardown only.` and carry on")
    expect(run).not.toContain("no issue to cancel.` and stop")
    expect(run).toContain(
      "moving a done one to canceled would undo finished work",
    )
    expect(run).toContain("finish cleans up after a merge")
  })

  it("never cancels an issue close only looked up, and keeps one other pull requests used", () => {
    const run =
      files.find((f) => f.path === "flows/claude/cancel/references/run.md")
        ?.content ?? ""
    expect(run).toContain(
      "keep what turns up as `<candidates>`, never `<issue>`",
    )
    expect(run).toContain("Each entry's `findIssue` op with `<branch>`")
    expect(run).toContain("in `force` mode too")
    expect(run).toContain("`<otherPrs>` isn't empty (a merged one counts")
    expect(run).toContain("open, merged, or closed, are `<otherPrs>`")
  })

  it("refuses on a protected branch in sync, ready, merge, and close", () => {
    const skill = (id: string) =>
      files.find((f) => f.path === flowPath(id))?.content ?? ""
    expect(skill("sync")).toContain(
      "because the branch is in the config's `repo.protectedBranches`",
    )
    for (const id of ["ready", "finish", "cancel/references/run"]) {
      expect(skill(id), id).toMatch(
        /configure\.ts" get repo\.protectedBranches --optional/,
      )
    }
    expect(skill("ready")).toContain("Refusing to ready <branch>")
    expect(skill("finish")).toContain("Refusing to merge from <branch")
    expect(skill("cancel/references/run")).toContain("one of `<protected>`")
  })

  it("never reads a failed lookup as none, clean, or no issue", () => {
    const skill = (id: string) =>
      files.find((f) => f.path === flowPath(id))?.content ?? ""
    const main = skill("sync")
    expect(main).toContain("**A failed read is not an absence.**")
    expect(main).toContain("On `search skipped`, plan no issue")
    expect(main).not.toContain("On `search skipped`, plan a new issue")
    expect(main).toContain("Sync files no issue on a failed lookup.")
    expect(main).toContain("Sync won't guess there's none")
    expect(skill("sync/references/local")).toContain(
      "A read that failed is never clean.",
    )
    expect(skill("sync/references/local")).not.toContain(
      "then treat it as `clean`",
    )
    expect(skill("sync/references/report")).toContain(
      "Couldn't read whether <branch> still merges cleanly",
    )
  })

  it("adds no attribution of its own to commits or the PR block", () => {
    const main =
      files.find((f) => f.path === "flows/claude/sync/flow.md")?.content ?? ""
    expect(main).toContain("**Add no attribution of your own.**")
    expect(main).toContain(
      "neither adding what they don't ask for nor stripping what they do",
    )
    const local =
      files.find((f) => f.path === "flows/claude/sync/references/local.md")
        ?.content ?? ""
    expect(local).toContain(
      "with no attribution beyond what those instructions require (none at all with `<attribution>` `none`)",
    )
  })

  it("writes no attribution at all when repo.attribution is none, in sync and ready", () => {
    const read = (path: string) =>
      files.find((f) => f.path === path)?.content ?? ""
    const main = read("flows/claude/sync/flow.md")
    expect(main).toContain("repo.attribution --optional")
    expect(main).toContain(
      "The exception is `<attribution>` `none` (`repo.attribution`)",
    )
    const ready = files
      .filter((f) => f.path.startsWith("flows/claude/ready/"))
      .map((f) => f.content)
      .join("\n")
    expect(ready).toContain("get repo.attribution --optional` prints `none`")
  })

  it("links a not-found ref with linkNotFound, and drops the before-and-after when asked", () => {
    const main =
      files.find((f) => f.path === "flows/claude/sync/flow.md")?.content ?? ""
    expect(main).toContain(
      "get sync.requireBase sync.linkUnverified sync.linkNotFound sync.beforeAfter repo.attribution --optional",
    )
    expect(main).toContain(
      "with `<linkNotFound>`, one that says it's missing counts too",
    )
    const remote =
      files.find((f) => f.path === "flows/claude/sync/references/remote.md")
        ?.content ?? ""
    expect(remote).toContain(
      "- **Before and after:** skip it when `<beforeAfter>` is false.",
    )
  })

  it("files a sync sub-issue by the ticket rules, and assigns on sync when asked", () => {
    const remote =
      files.find((f) => f.path === "flows/claude/sync/references/remote.md")
        ?.content ?? ""
    expect(remote).toMatch(
      /configure\.ts" get tickets\.dueDateRequired tickets\.estimateScale tickets\.blockerMark tickets\.parentFollowsSubIssues tickets\.planningDoc tickets\.assignOnSync --optional/,
    )
    expect(remote).toMatch(
      /tickets\.ts" follow --parent <dir>\/parent\.json --sub <dir>\/sub\.json/,
    )
    expect(remote).toMatch(
      /tickets\.ts" notes --plan <dir>\/planning\/plan\.json --notes <dir>\/planning\/notes\.md --out <dir>\/planning\/section\.md/,
    )
    expect(remote).toMatch(/tickets\.ts" planning-line --plan <dir>\/planning/)
    expect(remote).toContain("run the entry's `recordNotes` op")
    expect(remote).toContain("**With `<assignOnSync>` true,**")
    expect(remote).toContain(
      "but for the assignee, with `tickets.assignOnSync`",
    )
    expect(remote).toContain(
      "add it at the start, `<blockerMark> <title>`, when the user or this session says the work stops a customer",
    )
    expect(remote).toContain("**The survey's `format.linkStyle`:** `url`")
  })

  it("commits and pushes without catching up on --no-catch-up", () => {
    const skill = (id: string) =>
      files.find((f) => f.path === flowPath(id))?.content ?? ""
    expect(skill("sync")).toContain("[--no-catch-up]")
    expect(skill("sync")).toMatch(
      /sync\.ts" survey <mode> --base <base> --pr <pr> \[--error-ref <ref>\]\.\.\. \[--pr-body <file> \[--error-label <name>\]\.\.\.\] \[--no-catch-up\]/,
    )
    expect(skill("sync/references/local")).toContain(
      "**Skip with `--no-catch-up`:**",
    )
  })

  it("ranks recent issues with tickets.ts match in cancel's issue search", () => {
    const run =
      files.find((f) => f.path === "flows/claude/cancel/references/run.md")
        ?.content ?? ""
    expect(run).toMatch(
      /tickets\.ts" match --plan <dir>\/match\.json --issues <dir>\/issues\.json/,
    )
    expect(run).toContain("<its recentIssues op's issues>")
    expect(run).toContain("when `recentIssues` is `unsupported` or fails")
    expect(run).toContain("/agent-flows/cancel")
  })

  it("reports the stacking tool's link even when submit printed none", () => {
    const report =
      files.find((f) => f.path === "flows/claude/sync/references/report.md")
        ?.content ?? ""
    expect(report).toContain(
      "its `prUrl` op with `<url>` the pull request's URL",
    )
    expect(report).toContain("with the PR's URL (and the stacking tool's link)")
  })

  it("ranks every recent issue with tickets.ts match before judging the rest", () => {
    const main =
      files.find((f) => f.path === "flows/claude/create-tickets/flow.md")
        ?.content ?? ""
    expect(main).toContain("run its `recentIssues` op once")
    expect(main).toMatch(
      /tickets\.ts" match --plan <dir>\/<plan file> --issues <dir>\/issues\.json/,
    )
  })

  it("ranks unranked new work: minor, then the current issue's, then the default", () => {
    const main =
      files.find((f) => f.path === "flows/claude/create-tickets/flow.md")
        ?.content ?? ""
    expect(main).toContain("**The current issue,** in default mode only")
    expect(main).toMatch(
      /\*\*Unranked work:\*\*[\s\S]*"priorityFrom": "minor"[\s\S]*"priorityFrom": "<ID>"[\s\S]*listed in `defaults`/,
    )
  })

  it("ranks by the notes, then the team's guidance, then the built-in rules", () => {
    const all = renderBase()
    for (const host of ["claude", "cursor", "codex", "amp"]) {
      const file = (path: string) =>
        all.find((f) => f.path === `flows/${host}/${path}`)?.content ?? ""
      const main = file("create-tickets/flow.md")
      expect(main).toMatch(/get tickets\.[^`]*tickets\.priorityGuidance/)
      expect(main).toContain("When `priorityGuidance` names a file, read that")
      const order = [
        "a rank the notes or the user give always wins",
        '"priorityFrom": "guidance"',
        "**The built-in rules,** where the guidance says nothing",
        '"priorityFrom": "minor"',
        '"priorityFrom": "<ID>"',
        "listed in `defaults`; with neither",
        '"priorityFrom": "judged"',
      ].map((text) => main.indexOf(text, main.indexOf("**Unranked work:**")))
      expect(order).not.toContain(-1)
      expect(order).toEqual([...order].sort((a, b) => a - b))
      expect(main).toContain("don't override it with `judged`")
      expect(file("create-tickets/references/confirm.md")).toContain(
        "`(guidance)`",
      )
      expect(file("create-tickets/references/apply.md")).toContain(
        "`none, guidance: ",
      )
      expect(file("start-work/flow.md")).toContain("tickets.priorityGuidance")
      expect(file("configure/flow.md")).toContain("`priorityGuidance`: ")
    }
  })

  it("takes the source issue's priority whether it is open or closed", () => {
    const all = renderBase()
    for (const host of ["claude", "cursor", "codex", "amp"]) {
      const flow = (id: string) =>
        all.find((f) => f.path === `flows/${host}/${id}/flow.md`)?.content ?? ""
      const main = flow("create-tickets")
      const current = main
        .split("\n")
        .find((line) => line.startsWith("5. **The current issue,**"))
      expect(current).toContain("a closed issue is still the current issue")
      expect(current).not.toContain("when the issue is closed")
      // `findIssue` only finds open issues, so closed ones need these.
      expect(current).toMatch(/sync\.ts" issue/)
      expect(current).toContain("`recentIssues`")
      expect(main).toContain(
        "whether the issue is open, done, or canceled: never fall back to the default because it's closed",
      )
      expect(flow("start-work")).toContain("even when that issue is closed")
    }
  })

  it("chains start-ticket-queue to start-work, and start-work to create-tickets", () => {
    const skill = (id: string) =>
      files.find((f) => f.path === flowPath(id))?.content ?? ""
    const startTicketQueue = skill("start-ticket-queue")
    expect(startTicketQueue).toContain(
      "Run the start-work flow (read `$DEV_FLOWS_BASE/flows/claude/start-work/flow.md` and follow it, with the same caller, so its commands are `/<caller>:<name>` too) with `<ID> --yes --run <ID> <flags>`",
    )
    // Each start runs in the background, and the next question doesn't wait.
    expect(startTicketQueue).toContain(
      "start it in the background, and ask about the next issue in the same turn",
    )
    expect(startTicketQueue).toContain(
      "First wait for every start still running",
    )
    const startWork = skill("start-work")
    // Work in another repository starts by that repository's config.
    expect(startWork).toContain('[--workspaces-repository "<name>"]')
    expect(startWork).toMatch(
      /`config=own`: its own\. Run `node "[^"]+\/configure\.ts" integrations workspaces --repository "<path>"`/,
    )
    // Starts running at once keep their files apart and open one at a time.
    expect(startWork).toContain("plus `/<name>` with `--run <name>`")
    expect(startWork).toMatch(
      /first `node "[^"]+\/work\.ts" lock`[\s\S]*createWorkspace[\s\S]*work\.ts" unlock --token <token>`, whether the op worked or failed/,
    )
    expect(startWork).toContain(
      "run the create-tickets flow (read `$DEV_FLOWS_BASE/flows/claude/create-tickets/flow.md` and follow it, with the same caller, so its commands are `/<caller>:<name>` too) with the text and `--yes`",
    )
    expect(startWork).toContain(
      "Run the create-tickets flow (read `$DEV_FLOWS_BASE/flows/claude/create-tickets/flow.md` and follow it, with the same caller, so its commands are `/<caller>:<name>` too) with `match` and the text",
    )
    expect(startWork).toContain("/agent-flows/create-tickets")
    expect(startWork).toContain("ids --plan <create-tickets dir>/match.json")
    expect(skill("create-tickets")).toContain("<dir>/match.json")
  })

  it("stops on an unknown flag in every skill that takes flags, and only there", () => {
    const flagged = new Set(
      wrappers
        .filter((f) => /^argument-hint: .*--/m.test(f.content))
        .map((f) => f.flowId),
    )
    const takesFlags = files.filter(
      (f) => flagged.has(f.flowId) && f.path.endsWith("/flow.md"),
    )
    expect(takesFlags.map((f) => f.path)).toEqual([
      "flows/claude/create-tickets/flow.md",
      "flows/claude/ready/flow.md",
      "flows/claude/start-ticket-queue/flow.md",
      "flows/claude/start-work/flow.md",
      "flows/claude/sync/flow.md",
    ])
    // Modes the entry skill sends on with their flags unread.
    const modes = ["names", "sections"].map(
      (of) => `flows/claude/sync/references/workspace-${of}.md`,
    )
    for (const file of files) {
      expect(file.content.includes(UNKNOWN_FLAGS)).toBe(
        takesFlags.includes(file) || modes.includes(file.path),
      )
    }
  })

  it("runs ready's cleanup inline, then publishes between two syncs", () => {
    expect(devKit.describeFlow(readyFlow)).toMatchInlineSnapshot(`
      "Flow: ready ({{cmd}}ready)
      Default mode: default
      Entries:
        default → main/prepare
        loop → main/prepare
        draft → main/prepare
        help → main/help

      Phase: main
        main/help [action]
          default → <end>
          loop → <end>
          draft → <end>
          help → <end>
        main/prepare [action]
          default → run/sync-local
          loop → run/sync-local
          draft → run/sync-local
          help → <end>
      Phase: run
        run/sync-local [action]
          default → run/publish
          loop → run/publish
          draft → run/publish
          help → run/publish
        run/publish [action]
          default → run/sync-remote
          loop → run/sync-remote
          draft → run/sync-remote
          help → run/sync-remote
        run/sync-remote [action]
          default → run/ci
          loop → run/ci
          draft → run/ci
          help → run/ci
        run/ci [action]
          default → run/report
          loop → run/report
          draft → run/report
          help → run/report
        run/report [action]
          default → <end>
          loop → <end>
          draft → <end>
          help → <end>"
    `)
  })

  it("finds a stacked branch's parent one way in every flow that reads it", () => {
    const withParent = files
      .filter((f) => f.content.includes("check it hasn't already merged"))
      .map((f) => f.path)
    expect(withParent).toEqual([
      "flows/claude/audit/references/run.md",
      "flows/claude/evaluate/references/run.md",
      "flows/claude/finish/flow.md",
      "flows/claude/ready/flow.md",
      "flows/claude/sync/references/local.md",
    ])
    for (const file of files) {
      expect(file.content).not.toContain("`parent` op when there is one")
    }
  })

  describe("audit", () => {
    const main =
      files.find((f) => f.path === "flows/claude/audit/flow.md")?.content ?? ""
    const run =
      files.find((f) => f.path === "flows/claude/audit/references/run.md")
        ?.content ?? ""

    it("goes from the checks back to the audit, and reports from either", () => {
      expect(devKit.describeFlow(auditFlow)).toMatchInlineSnapshot(`
        "Flow: audit ({{cmd}}audit)
        Default mode: default
        Entries:
          default → run/scope
          loop → run/scope
          help → main/help

        Phase: main
          main/help [action]
            default → <end>
            loop → <end>
            help → <end>
        Phase: run
          run/scope [action]
            default → run/audit
            loop → run/audit
            help → run/audit
          run/audit [branch]
            default → run/report, run/report, run/report, run/report, run/fix
            loop → run/report, run/report, run/report, run/report, run/fix
            help → run/report, run/report, run/report, run/report, run/fix
          run/fix [action]
            default → run/verify
            loop → run/verify
            help → run/verify
          run/verify [branch]
            default → run/report, run/report, run/report, run/audit
            loop → run/report, run/report, run/report, run/audit
            help → run/report, run/report, run/report, run/audit
          run/report [action]
            default → <end>
            loop → <end>
            help → <end>"
      `)
    })

    it("loops only in loop mode, and the last pass allowed only audits", () => {
      expect(run).toContain("**`default` mode**: one pass is done.")
      expect(run).toMatch(
        /- \*\*`loop` mode\*\*: audit the updated code → step 2/,
      )
      const cap = run.indexOf("this is pass `<maxPasses>`")
      const clean = run.indexOf("**nothing is left to fix**")
      const fix = run.indexOf("**otherwise**: fix them → step 3")
      expect(clean).toBeGreaterThan(-1)
      // A clean last pass is clean, so it's read before the cap.
      expect(cap).toBeGreaterThan(clean)
      expect(fix).toBeGreaterThan(cap)
      expect(run).toContain("not a clean result")
      expect(run).toContain("`<maxPasses>` (rounded down; `null` reads as 6)")
    })

    it("stops on a fix that didn't hold, churn, and a check it can't settle, but not on a judgment call", () => {
      expect(run).toContain("**a finding came back**: stop")
      expect(run).toContain("second pass in a row whose every finding to fix")
      expect(run).toContain("**there was a check you couldn't settle**: stop")
      expect(run).toContain(
        "This doesn't stop the run: the others still get fixed.",
      )
    })

    it("records the person's work before any edit, and checks the branch before each pass's", () => {
      const started = run.indexOf('audit.ts" start`')
      const checked = run.indexOf(
        'Just before the first edit of each pass, `node "$DEV_FLOWS_BASE/src/commands/audit.ts" changes`',
      )
      expect(started).toBeGreaterThan(-1)
      expect(checked).toBeGreaterThan(started)
      expect(main).toContain("**The person's uncommitted edits stay.**")
      expect(main).toContain("**Never commit, push, or write to a service.**")
      expect(run).toContain("Leave out `commands.fix`")
    })

    it("never edits for a pull request that isn't this checkout's", () => {
      expect(run).toContain(
        "audit it only when it's `<pr>`, the open pull request of the branch checked out here",
      )
      expect(run).toContain("Otherwise **stop, having changed nothing**")
      for (const text of [main, run]) {
        expect(text).not.toMatch(/git (push|commit|switch|worktree add)\b/)
      }
    })

    it("reads the scope again each pass, and tells the reviewer nothing of earlier ones", () => {
      expect(run).toContain(
        "**Read the scope again, from the second pass on.**",
      )
      expect(run).toContain("what earlier passes found, or what was fixed")
    })
  })

  describe("evaluate", () => {
    const run =
      files.find((f) => f.path === "flows/claude/evaluate/references/run.md")
        ?.content ?? ""

    it("reads the new settings, and fetches the base only when asked", () => {
      expect(run).toContain(
        "get evaluate.record evaluate.scope evaluate.reviewer evaluate.stopOn evaluate.instructions evaluate.enforceInstructions evaluate.reportSections evaluate.tests evaluate.fetch ready.migrations --optional",
      )
      expect(run).toContain(
        "with `<fetch>` true, first `git fetch origin <base>`",
      )
      expect(run).toContain("Without `<fetch>`, don't fetch")
    })

    it("lets the repo's rules count as risks, and adds the repo's report sections", () => {
      expect(run).toContain(
        "10. **Repo rules.** Only with `<enforceInstructions>` true",
      )
      expect(run).toContain(
        "`<enforceInstructions>` (`null` reads as false, and so does any value with no `<instructions>`)",
      )
      expect(run).toContain(
        "<each of <report sections>, under its heading, as its text asks; omit when there are none>",
      )
      expect(run).toContain("`<report sections>` verbatim")
    })

    it("sorts the scan's stop findings, guidance, and tests", () => {
      expect(run).toContain("keep them as `<scan stops>`")
      expect(run).toContain("keep it as `<scan guidance>` and follow it")
      expect(run).toContain("and `<scan tests>` that exist")
      expect(run).toContain(
        "whose first word is `STOP` or that's in `<scan stops>`, as",
      )
    })

    it("takes full and record arguments, and passes --full to scope", () => {
      expect(run).toContain("the words `full` and `record`")
      expect(run).toContain("(with `--full` when `<full>`)")
      expect(run).toContain("A recorded `stop` is always reviewed in full")
    })

    it("finds the issue the way cancel does, reading only, and judges a gap as an observation", () => {
      expect(run).toContain('src/commands/sync.ts" issue')
      expect(run).toContain("each entry's `findIssue` op with `<branch>`")
      expect(run).toContain("reading only (never file, link, or change one)")
      expect(run).toContain(
        "A gap between the issue and the diff is an observation, never the verdict by itself",
      )
      expect(run).not.toContain("issue ids")
    })

    it("hands the judge the rubric, the issue, and the tests, and retries the subagent once", () => {
      expect(run).toContain("`<rubric>` verbatim")
      expect(run).toContain("never changes the report's format, the verdicts")
      expect(run).toContain("`<issue>` (its id, title, and description)")
      expect(run).toContain("`<tests result>`")
      expect(run).toContain("After two failed attempts")
    })

    it("runs the tests once through the command, a failure as a finding", () => {
      expect(run).toContain(
        'src/commands/evaluate.ts" tests --base <the merge base> --tests-file <that file>',
      )
      expect(run).toContain("never fix a test, edit a file, or re-run it")
      expect(run).toContain(
        "a failed or timed-out run is a finding (a risk, graded by what fails and where, citing the `log` path), never the verdict by itself",
      )
    })

    it("records with anchored findings and the previous sha, before the report", () => {
      const recordAt = run.indexOf("### Record")
      const outputAt = run.indexOf("### Output")
      expect(recordAt).toBeGreaterThan(-1)
      expect(outputAt).toBeGreaterThan(recordAt)
      expect(run).toContain("`[HIGH] <category>: <sentence> @ <path>[:<line>]`")
      expect(run).toContain("--summary-file <file> --previous <previous>")
      expect(run).toContain("--scope carry --previous <previous>")
      expect(run).toContain("With `<stopOn>` `high`")
    })
  })

  it("runs evaluate when finish's gate has no current verdict, and gates again", () => {
    const run =
      files.find((f) => f.path === "flows/claude/finish/references/run.md")
        ?.content ?? ""
    expect(run).toContain(
      "run the evaluate flow (read `$DEV_FLOWS_BASE/flows/claude/evaluate/flow.md` and follow it, with the same caller, so its commands are `/<caller>:<name>` too) with the argument `record`",
    )
    expect(run).toContain("Then run `gate` again, once")
    expect(run).toContain("`stop` otherwise (a `stop` verdict)")
    expect(run).toContain(
      "get finish.evaluateWith --optional`: `<evaluateWith>`, the command that evaluates for this gate",
    )
    expect(run).toContain(
      "With any other `<evaluateWith>`, run `/<caller>:<evaluateWith>` instead, the front end's own review",
    )
    expect(run).toContain(
      "re-run /<caller>:<evaluateWith> and /<caller>:finish.",
    )
    expect(run).not.toContain("Run /<caller>:evaluate on <branch>")
  })

  it("merges only the commit CI passed on, and cleans up only after", () => {
    const run =
      files.find((f) => f.path === "flows/claude/finish/references/run.md")
        ?.content ?? ""
    const ci = run.indexOf('ready.ts" ci start --sha <sha>')
    const state = run.indexOf("The `prMergeState` op")
    const merge = run.indexOf(
      "the `prMerge` op with <N>, the method, and `<sha>`",
    )
    const merged = run.indexOf("its state must be merged")
    const closeOut = run.indexOf("too) with the argument `remote`", merged)
    const remove = run.indexOf("git push origin --delete <branch>")
    expect(ci).toBeGreaterThan(-1)
    expect(state).toBeGreaterThan(ci)
    expect(merge).toBeGreaterThan(state)
    expect(merged).toBeGreaterThan(merge)
    expect(closeOut).toBeGreaterThan(merged)
    expect(remove).toBeGreaterThan(closeOut)
  })

  it("completes the issue and cleans up without merging when the branch has nothing to land", () => {
    const main =
      files.find((f) => f.path === "flows/claude/finish/flow.md")?.content ?? ""
    const cleanup =
      files.find((f) => f.path === "flows/claude/finish/references/cleanup.md")
        ?.content ?? ""
    // The check comes before the gate that runs sync to open a pull request,
    // which the host refuses for a branch with no commits.
    const check = main.indexOf("### Nothing to land?")
    const gates = main.indexOf("### 1b. Gates")
    expect(check).toBeGreaterThan(-1)
    expect(gates).toBeGreaterThan(check)
    for (const read of [
      "`git status --porcelain` prints nothing",
      "`git rev-list --count origin/<base>..HEAD` is 0",
      "`git rev-list --count origin/<base>..origin/<branch>` is 0",
      "finds none, or one that's merged or closed",
    ]) {
      expect(main).toContain(read)
    }
    expect(main).toContain(
      "**Nothing to land (all four held)**: complete the issue and clean up without merging → the [Cleanup](references/cleanup.md) reference",
    )
    // Asked only to clean up, finish never lands what it finds instead.
    expect(main).toContain(
      "finish cleanup only cleans up a branch with nothing to land",
    )
    expect(cleanup).toContain(
      'hooks.ts" run finish.cleanup --flow finish --mode cleanup --branch <branch>',
    )
    expect(cleanup).toContain("runs the `cancel.after` hooks in its place")
    expect(cleanup).toContain("without `finish.after`")
    expect(cleanup).toContain("git push origin --delete <branch>")
    expect(cleanup).toContain('server.ts" stop')
    for (const write of ["prCreate", "prMerge"]) {
      expect(cleanup).not.toContain(write)
    }
    // Running finish says the work is finished, so the issue moves to done
    // with no merge, by the tracker's op: sync would read "no pull request" as
    // todo and a closed one as canceled.
    expect(wrapper("finish")).toContain(
      "it completes the issue (moves it to done) and cleans up",
    )
    expect(cleanup).toContain("`updateIssue` op with only `<state>` `done`")
    expect(cleanup).toContain("Both `close` and `tracker` move it")
    expect(cleanup).toContain("`<issueOnMerge>` is `leave`;")
    expect(cleanup).toContain("it's already done")
    expect(cleanup).toContain("finish never cancels an issue")
    expect(cleanup).toContain("Moved [<ID>: <title>](<URL>) to done.")
    expect(cleanup).toContain("`resolveIssue` op")
    for (const file of files) {
      expect(file.content).not.toContain("on its own account, and it never")
      expect(file.content).not.toContain("without touching the issue")
    }
  })

  it("counts a teardown prompt as a hook that ran, and names the config that sets none", () => {
    const cleanup =
      files.find((f) => f.path === "flows/claude/finish/references/cleanup.md")
        ?.content ?? ""
    expect(cleanup).toContain("count it as a hook that ran")
    expect(cleanup).toContain(
      "`<owner>/<repo>'s .agent-flows/config.json sets no teardown hooks",
    )
    expect(cleanup).toContain(
      "None configured (no call printed `borrowed`, `agent`, or anything in `ran`)",
    )
  })

  it("syncs only the pull request and issue with finish.sync remote", () => {
    const main =
      files.find((f) => f.path === "flows/claude/finish/flow.md")?.content ?? ""
    const run =
      files.find((f) => f.path === "flows/claude/finish/references/run.md")
        ?.content ?? ""
    expect(main).toMatch(
      /finish\.deployLogLines finish\.sync finish\.ciTimeout/,
    )
    const remote = run.indexOf("- **`remote`:** nothing in finish pushes")
    const unpushed = run.indexOf(
      "and finish.sync is remote, so finish won't push them",
    )
    const ci = run.indexOf('ready.ts" ci start --sha <sha>')
    expect(remote).toBeGreaterThan(-1)
    expect(unpushed).toBeGreaterThan(remote)
    expect(ci).toBeGreaterThan(unpushed)
  })

  it("waits finish.deployTimeout, tails failed steps' logs, and keeps skipped steps apart", () => {
    const run =
      files.find((f) => f.path === "flows/claude/finish/references/run.md")
        ?.content ?? ""
    expect(run).toContain("or `<deployTimeout>` minutes have gone by")
    expect(run).not.toContain("or 30 minutes have gone by")
    expect(run).toContain(
      "for each failed step with a `log`, the source-control entry's `checkLog` op",
    )
    expect(run).toContain("`skipped` ones aren't failures")
    expect(run).not.toContain("each step that didn't succeed")
  })

  it("waits finish.ciTimeout for CI, and gates on blocking reviewers and a clean tree", () => {
    const main =
      files.find((f) => f.path === "flows/claude/finish/flow.md")?.content ?? ""
    const run =
      files.find((f) => f.path === "flows/claude/finish/references/run.md")
        ?.content ?? ""
    expect(main).toMatch(
      /finish\.ciTimeout finish\.blockingReviewers finish\.requireClean finish\.runReady finish\.catchUps --optional/,
    )
    expect(main).toContain("`null` reads as 30")
    expect(run).toContain("--timeout <ciTimeout × 60> --required-only")
    expect(run).not.toContain("--timeout 1800")
    expect(run).toContain("ready.requireChecks needs one to")
    expect(run).toContain(
      "With `<ciTimeout>` 0, don't wait: run that `ci wait` once with `--max-wait 1`",
    )
    expect(run).toContain(
      "**Skip when `<unresolvedThreads>` is `allow` and `<blockingReviewers>` is empty.**",
    )
    // The clean-tree gate comes before the sync that would commit the tree.
    const clean = main.indexOf("With `<requireClean>` true, run gate 2 first")
    const sync = main.indexOf("1. **No pull request?**")
    expect(clean).toBeGreaterThan(-1)
    expect(sync).toBeGreaterThan(clean)
  })

  it("runs ready loop from finish when ready never ran on the branch, unless skipped", () => {
    const main =
      files.find((f) => f.path === "flows/claude/finish/flow.md")?.content ?? ""
    const run =
      files.find((f) => f.path === "flows/claude/finish/references/run.md")
        ?.content ?? ""
    const ready =
      files.find((f) => f.path === "flows/claude/ready/flow.md")?.content ?? ""
    expect(wrapper("finish")).toContain(
      'argument-hint: "[stack | branch] [squash | merge | rebase] [no-ready] [cleanup]"',
    )
    expect(main).toMatch(
      /finish\.requireClean finish\.runReady finish\.catchUps/,
    )
    const decide = main.indexOf("### 1f. Ready")
    expect(decide).toBeGreaterThan(main.indexOf("### 1e."))
    expect(main.slice(decide)).toContain('ready.ts" last')
    expect(main.slice(decide)).toContain("Not with the `no-ready` argument")
    // Ready replaces finish's own sync, before the CI wait.
    const loop = run.indexOf(
      "run the ready flow (read `$DEV_FLOWS_BASE/flows/claude/ready/flow.md` and follow it, with the same caller, so its commands are `/<caller>:<name>` too) with the argument `loop` in place of the sync below",
    )
    expect(loop).toBeGreaterThan(-1)
    expect(run.indexOf('ready.ts" ci start --sha <sha>')).toBeGreaterThan(loop)
    // Ready marks its run, before its own hooks.
    const mark = ready.indexOf('ready.ts" mark --mode <mode>')
    expect(mark).toBeGreaterThan(-1)
    expect(ready.indexOf("run ready.before")).toBeGreaterThan(mark)
  })

  it("catches a branch that fell behind during the CI wait up and waits again, within finish.catchUps", () => {
    const main =
      files.find((f) => f.path === "flows/claude/finish/flow.md")?.content ?? ""
    const run =
      files.find((f) => f.path === "flows/claude/finish/references/run.md")
        ?.content ?? ""
    expect(main).toContain("`null` reads as 3")
    expect(main).toContain(
      "**The only push between the CI wait and the merge is a catch-up**",
    )
    expect(main).not.toContain("Nothing is pushed between the CI pass")
    expect(run).toContain(
      "Push nothing from here to the merge but a catch-up, and every catch-up goes back to the CI wait on its new head.",
    )
    const state = run.indexOf("### Merge state")
    const catchUp = run.indexOf("### Catch up")
    const merge = run.indexOf("### Merge one branch")
    expect(state).toBeGreaterThan(run.indexOf("### Wait for CI"))
    expect(catchUp).toBeGreaterThan(state)
    expect(merge).toBeGreaterThan(catchUp)
    const section = run.slice(catchUp, merge)
    // Only with full sync, only for one branch, and only up to the cap.
    expect(section).toContain("`<syncMode>` is `full`")
    expect(section).toContain("A `stack` stops")
    expect(section).toContain("Fewer than `<catchUps>` catch-ups have run")
    expect(section).toContain("or raise finish.catchUps.")
    // Sync, or ready loop when finish ran ready, then everything from the
    // beforeCi hooks again on the new head.
    expect(section).toContain("with the argument `loop` again")
    expect(section).toContain("but only by resolving conflicts in <files>")
    expect(section).toContain(
      "go back to **The repo's `beforeCi` hooks** above and run everything from there again on the new head",
    )
    expect(section).toContain("a fresh `ci start` and CI wait")
    // A host refusing a merge as out of date is behind too.
    expect(run).toContain("treat it as `behind` and catch up as above")
    expect(run).toContain("- **Catch-ups:** how many times finish caught")
  })

  it("reads code-scanning alerts, works past rollups, and stops on no progress", () => {
    const run =
      files.find((f) => f.path === "flows/claude/ready/references/run.md")
        ?.content ?? ""
    expect(run).toContain("its findings are the `codeScanningAlerts` op's")
    expect(run).toContain("| **Code scanning** |")
    expect(run).toContain("never fix a check in `rollupFailures`")
    expect(run).toContain("- `noProgress`:")
    expect(run).toContain("a stalled fix, or `noProgress` ends it")
    expect(run).toContain("`skipped`: the workflow woke for it")
  })

  it("bookends ready's publish with sync local and sync remote", () => {
    const run =
      files.find((f) => f.path === "flows/claude/ready/references/run.md")
        ?.content ?? ""
    const local = run.indexOf(
      "Run the sync flow (read `$DEV_FLOWS_BASE/flows/claude/sync/flow.md` and follow it, with the same caller, so its commands are `/<caller>:<name>` too) with the argument `local`",
    )
    const ready = run.indexOf("the `prReady` op")
    const remote = run.indexOf(
      "Run the sync flow (read `$DEV_FLOWS_BASE/flows/claude/sync/flow.md` and follow it, with the same caller, so its commands are `/<caller>:<name>` too) with the argument `remote`",
    )
    const ci = run.indexOf('ready.ts" ci start --sha <sha>')
    expect(local).toBeGreaterThan(-1)
    expect(ready).toBeGreaterThan(local)
    expect(ci).toBeGreaterThan(ready)
    expect(remote).toBeGreaterThan(ci)
    expect(run).toContain("Skip in `draft` mode")
  })

  it("tells every hook run how to wait on a long hook and recheck a task", () => {
    const runs = files.filter((f) => f.content.includes('hooks.ts" run '))
    expect(runs.length).toBeGreaterThan(0)
    for (const file of runs) {
      expect(file.content, file.path).toContain(
        "run the same command again with `--wait <running.resume>` in place of any `--after`",
      )
      expect(file.content, file.path).toContain(
        "add `--max-wait <a bit under that limit, in seconds>` to every `hooks.ts run`",
      )
      expect(file.content, file.path).toContain("with `agent.recheck`")
      expect(file.content, file.path).toContain(
        "fix each one you can with confidence and leave the rest, which is not a stop",
      )
      expect(file.content, file.path).toContain("comes back in `open`")
    }
  })

  it("lists a recheck: report hook's open findings in ready's report", () => {
    const report = files.find((f) => f.path.endsWith("ready/references/run.md"))
    expect(report?.content).toContain("**Open findings:**")
  })

  it("reports hooks only when one ran", () => {
    const flows = files.filter((f) =>
      f.content.includes("**Run the repo's hooks around this command.**"),
    )
    expect(flows.length).toBeGreaterThan(0)
    for (const file of flows) {
      expect(file.content, file.path).toContain(
        "When `ran` lists any hook, say in the report which ran at each point",
      )
      expect(file.content, file.path).toContain(
        "when no point ran one, leave hooks out of the report",
      )
      expect(file.content, file.path).not.toContain(
        "Say in the report which hooks ran at each point",
      )
    }
  })

  it("passes the pull request to ready's hooks, and runs beforeFixPush between a fix batch's commit and its push", () => {
    const main =
      files.find((f) => f.path === "flows/claude/ready/flow.md")?.content ?? ""
    const run =
      files.find((f) => f.path === "flows/claude/ready/references/run.md")
        ?.content ?? ""
    for (const point of ["ready.before", "ready.beforePublish"]) {
      expect(main).toContain(
        `run ${point} --flow ready --mode <mode> --base <mergeBase> --pr <pr>\``,
      )
    }
    expect(run).toContain(
      "run ready.beforePush --flow ready --mode <mode> --base <mergeBase> --pr <its number>`",
    )
    expect(main).toContain(
      "run ready.after after --flow ready --mode <mode> --base <mergeBase> --pr <the pull request's number> --outcome",
    )
    const batch = run.indexOf("Then commit them in one batch")
    const fixPush = run.indexOf(
      'hooks.ts" run ready.beforeFixPush --flow ready --mode <mode> --base <mergeBase> --pr',
    )
    const push = run.indexOf("Push as the publish step does", batch)
    expect(batch).toBeGreaterThan(-1)
    expect(fixPush).toBeGreaterThan(batch)
    expect(push).toBeGreaterThan(fixPush)
  })

  it("tells sync's after hooks what the run did, and finish's whether it merged and on which commit", () => {
    const sync =
      files.find((f) => f.path === "flows/claude/sync/flow.md")?.content ?? ""
    expect(sync).toContain(
      "run after --flow sync --mode <mode> --pr <the pull request's number> --issue <the branch's issue id> --result <result> [--issue-filed] --outcome",
    )
    expect(sync).toContain("`noop` (neither: the no-op gate, or nothing to do)")

    const merge =
      files.find((f) => f.path === "flows/claude/finish/flow.md")?.content ?? ""
    expect(merge).toContain("[--merged --merge-commit <landed>] --outcome")
    const run =
      files.find((f) => f.path === "flows/claude/finish/references/run.md")
        ?.content ?? ""
    const merged = run.indexOf("its state must be merged")
    const commit = run.indexOf("### Merge commit")
    const closeOut = run.indexOf("### Close out")
    const watch = run.indexOf("### Watch the deployment")
    expect(commit).toBeGreaterThan(merged)
    expect(closeOut).toBeGreaterThan(commit)
    expect(watch).toBeGreaterThan(closeOut)
    expect(
      run.match(/the source-control entry's `mergeCommit` op/g),
    ).toHaveLength(1)
  })

  it("gives evaluate's scan hooks the scope and the evaluation it follows", () => {
    const run =
      files.find((f) => f.path === "flows/claude/evaluate/references/run.md")
        ?.content ?? ""
    expect(run).toContain(
      "--scope <full or delta, as the scope above says> --since <since> --pr <the PR's number>`",
    )
    expect(run).toContain("one that exits 2 is a `stop`, not a task")
  })

  it("runs preview's afterOpen hooks on the page it opened, in a browser it can drive", () => {
    const skill =
      files.find((f) => f.path === "flows/claude/preview/flow.md")?.content ??
      ""
    expect(skill).toContain(
      "run preview.afterOpen --flow preview --mode <mode> --url <target>`",
    )
    expect(skill).toContain("Never open another browser to do it")
    expect(skill.indexOf("## 5. The repo's steps on the page")).toBeGreaterThan(
      skill.indexOf("## 4. Make sure it loaded"),
    )
  })

  it("runs preview when asked to test the work in a browser, and tries it in the browser that opened", () => {
    for (const host of ["claude", "cursor", "codex", "amp"] as const) {
      const wrapper =
        renderDevFlowsFrontEnd(host).find((f) =>
          /skills\/(dev-flows-)?preview\/SKILL\.md$/.test(f.path),
        )?.content ?? ""
      expect(wrapper).toContain(
        "wants to watch the work in a browser (to see, try, check, or test it there)",
      )
      expect(wrapper).toContain("no ad hoc headless browser or script")
      expect(wrapper).toContain(
        "Not for running the test suite or the repo's e2e tests",
      )
    }
    const skill =
      files.find((f) => f.path === "flows/claude/preview/flow.md")?.content ??
      ""
    expect(skill).toContain("**The person's browser.**")
    expect(skill).toContain(
      "plainly runs in a workspace app with a browser beside it",
    )
    const step = skill.slice(
      skill.indexOf("## 6. Try it"),
      skill.indexOf("## 7. Report"),
    )
    expect(skill.indexOf("## 6. Try it")).toBeGreaterThan(
      skill.indexOf("## 5. The repo's steps on the page"),
    )
    expect(step).toContain("With no `<test>`, go on to the report.")
    expect(step).toContain(
      "Never switch to a headless browser, a Playwright or Puppeteer script",
    )
    expect(step).toContain("after each step look at the page")
    expect(step).toContain("as steps for the person to follow")
    expect(skill).toContain("- **Tried:** with a `<test>`, what was tested")
  })

  it("offers to work off a teammate's pull request, stacked unless told to push", () => {
    const all = (id: string) =>
      files
        .filter((f) => f.path.startsWith(`flows/claude/${id}/`))
        .map((f) => f.content)
        .join("\n")
    const queue = all("start-ticket-queue")
    expect(queue).toContain("tickets.queueTeammatePrs")
    expect(queue).toContain("[--no-teammate-prs]")
    expect(queue).toContain("`prAuthors` op")
    expect(queue).toContain("`currentUser` op")
    expect(queue).toContain("**Work off #<n>**")
    expect(queue).toContain("--pr <n> --pr-branch <stack|push>")
    expect(queue).toContain("`fork` (its branch is in another repository")
    const start = all("start-work")
    expect(start).toContain("[--pr <n> [--pr-branch <stack|push>]]")
    expect(start).toContain("`pr-merged #<n>`")
    expect(start).toContain("`<pr>` the line's `pr`")
    expect(start).toContain("its `track` op in that path")
    for (const flow of [queue, start]) {
      expect(flow).toContain(
        "**A teammate's branch changes only when the person says.**",
      )
    }
  })

  it("covers the gaps moving bitfab-dev onto the base found", () => {
    const all = (id: string) =>
      files
        .filter((f) => f.path.startsWith(`flows/claude/${id}/`))
        .map((f) => f.content)
        .join("\n")
    // A read-only tracker's same work: dropped, or still filed.
    expect(all("create-tickets")).toContain("tickets.linkedWork")
    expect(all("create-tickets")).toContain("Also tracked in <entry>")
    // The queue can leave read-only trackers out.
    expect(all("start-ticket-queue")).toContain("[--no-linked]")
    expect(all("start-ticket-queue")).toContain("tickets.queueLinked")
    // Ready can rerun only the checks for the failure it fixes.
    expect(all("ready")).toContain("ci.fixPushChecks")
    // The server for another branch.
    expect(all("server")).toContain("--branch <branch>")
    expect(all("server")).toContain("[<branch>]")
    // Prototype looks in the workspace app's pane before the session's browser.
    const look = all("prototype")
    expect(look.indexOf("In the workspace app's browser pane")).toBeLessThan(
      look.indexOf("Else when this session's browser tools can open"),
    )
  })

  it("leaves creating migrations to the repo's policy in ready, audit, and evaluate", () => {
    const all = (id: string) =>
      files
        .filter((f) => f.path.startsWith(`flows/claude/${id}/`))
        .map((f) => f.content)
        .join("\n")
    for (const [id, onAsk] of [
      ["ready", "stop and tell the user"],
      ["audit", "set the finding aside for the person"],
    ] as const) {
      const flow = all(id)
      expect(flow).toContain(
        "`create`: when a schema change has no migration, create it.",
      )
      expect(flow).toContain(`\`ask\`: never create one; ${onAsk}.`)
      expect(flow).toContain(
        "`unset`: `create` when the repo's agent instructions explicitly tell agents to create",
      )
      expect(flow).toContain("A set policy wins over the agent instructions.")
      // Forbidden whatever the policy is.
      expect(flow).toContain(
        "**Under every policy:** never edit, rename, or delete a migration that's already merged or applied",
      )
      expect(flow).toContain(
        "Never apply one to a shared or production database",
      )
      expect(flow).toContain("dependency or toolchain version")
    }
    // The old hard rule is gone, in the cleanup and in the CI pass.
    const ready = all("ready")
    expect(ready).not.toContain("Never create, edit, or apply a database")
    expect(ready).not.toContain("migrations need the user's approval")
    expect(ready).toContain("Go by the migrations policy")
    expect(ready).toContain("the migrations policy is to create it: create it")
    expect(all("evaluate")).toContain("ready.migrations --optional")
    expect(all("evaluate")).toContain(
      "With `create`, committing one is expected",
    )
  })

  it("makes sure preview's page loaded in a browser it can see, reloading while the server starts", () => {
    const skill =
      files.find((f) => f.path === "flows/claude/preview/flow.md")?.content ??
      ""
    expect(skill.indexOf("## 4. Make sure it loaded")).toBeGreaterThan(
      skill.indexOf("## 3. Open it"),
    )
    expect(skill).toContain(
      "Wait a few seconds and reload it in that same browser",
    )
    expect(skill).toContain("Never edit the code to make it go away here")
    expect(skill).toContain("A `000` (nothing answered)")
  })

  it("shows a prototype's mockup wherever the session can, outside the working tree unless kept", () => {
    const skill =
      files.find((f) => f.path === "flows/claude/prototype/flow.md")?.content ??
      ""
    expect(skill).toContain(
      'configure.ts" get prototype.style prototype.show --optional`',
    )
    expect(skill).toContain('`["page", "design", "browser"]` when it\'s `null`')
    expect(skill).toContain("A place `<show>` leaves out is never tried.")
    expect(skill).toContain('prototype.ts" dir`')
    expect(skill).toContain('prototype.ts" serve`')
    expect(skill).toContain('prototype.ts" stop`')
    expect(skill).toContain("**Keep it.**")
    expect(skill).toContain("**Record it.**")
    expect(skill).toContain('prototype.ts" record --name <name>')
    expect(skill).toContain("prints `kept` true")
    expect(skill).toContain("run before --flow prototype --mode <mode>")
    expect(skill).toContain("**Never the working tree, unless kept.**")
    const show = skill.slice(
      skill.indexOf("## 3. Show it"),
      skill.indexOf("## 4. Report"),
    )
    // A hosted page first, then the design tool, then a browser.
    expect(show.indexOf("**`page`: a page the host publishes.**")).toBeLessThan(
      show.indexOf("**`design`: the team's design tool.**"),
    )
    expect(show.indexOf("**`design`: the team's design tool.**")).toBeLessThan(
      show.indexOf("**`browser`: a browser.**"),
    )
    expect(skill).toContain('configure.ts" integrations design --optional`')
    expect(skill).toContain("`styleGuide` op")
    expect(skill).not.toMatch(/figma/i)
    const tool = skill.slice(skill.indexOf("## 5. Put it in the design tool"))
    expect(tool).toContain("**Run only when mode is `design`.**")
    expect(tool).toContain("at level `write`")
  })

  it("routes configure through confirm before writing", () => {
    expect(devKit.describeFlow(configureFlow)).toMatchInlineSnapshot(`
      "Flow: configure ({{cmd}}configure)
      Default mode: default
      Entries:
        default → configure/mode

      Phase: configure
        configure/mode [branch]
          default → configure/detect, configure/detect
        configure/detect [branch]
          default → <end>, configure/report, configure/fill, configure/fill
        configure/fill [action]
          default → configure/confirm
        configure/confirm [branch]
          default → configure/write, configure/fill, <end>
        configure/write [action]
          default → configure/report
        configure/report [action]
          default → <end>"
    `)
  })
})
