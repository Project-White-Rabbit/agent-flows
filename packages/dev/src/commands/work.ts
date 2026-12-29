// The mechanical half of the start-work and start-ticket-queue flows: which
// tickets get a workspace, on which branch, with what prompt, and the order
// start-ticket-queue goes through them in. Everything vendor-specific (reading
// issues, opening workspaces, moving issues) stays in the skills, which reach
// it through the configured integrations' ops and pass what they read in here
// as a JSON file.
//
// Git worktrees are read here directly: a branch checked out in any worktree
// of the repo already has someone on it, whichever app opened it.

import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import {
  addBranchLine,
  branchFromDescription,
  withoutLinkLines,
} from "../config/branch-line.ts"
import { CONFIG_PATH, getAt } from "../config/config.ts"
import { plainDocumentLinks } from "../config/links.ts"
import {
  DATE_TOKENS,
  DEFAULT_QUEUE_ORDER,
  DEFAULT_RANKS,
  DEFAULT_WORKSPACE_NAME,
  projectRepositories,
  type QueueOrderKey,
  ranksProblem,
  WORKSPACE_NAME_PLACEHOLDER,
  workspaceNameProblem,
} from "../config/sections/tickets.ts"
import { worktreePaths } from "../integrations/worktree/spec.ts"
import { neededConfig, repoRoot, repositoryConfig } from "./configure.ts"
import {
  type Flags,
  isMain,
  parseFlags,
  printJson,
  readJson,
  requiredFlag,
  run,
  runMain,
  runSubcommand,
  stateDir,
  USAGE_EXIT,
  UsageError,
} from "./lib.ts"
import { readBranchState } from "./sync.ts"
import {
  type Priority,
  priorityNamed,
  readRules,
  TEAMMATE_PR_BRANCHES,
  type TeammatePrBranch,
  PRIORITIES as TRACKER_PRIORITIES,
} from "./tickets.ts"

/** The issue tracker's priorities, most urgent first, then none. */
export const PRIORITIES = TRACKER_PRIORITIES

/** Workflow states as the issue tracker's `updateIssue` op names them. */
export type Stage = "todo" | "in progress" | "in review" | "done" | "canceled"

/** An issue as the tracker's `getIssue` op returned it, or not found. */
export type Ticket = {
  id: string
  title?: string
  url?: string
  description?: string | null
  stage?: Stage
  priority?: Priority
  /** The branch name the tracker suggests for it. */
  branchName?: string | null
  /** Its label by the kind of work, for `{category}` in a workspace name. */
  category?: string | null
  /** Its due date, `YYYY-MM-DD`, for `{due}` in a workspace name. */
  dueDate?: string | null
  /** The pull requests attached to it, by URL. */
  pullRequests?: string[]
  /** Its pull requests, as the source-control `prAuthors` op read them. */
  pulls?: Pull[]
  /** `getIssue` found nothing. */
  missing?: boolean
}

/** A pull request as the source-control integration's `prAuthors` op returned it. */
export type Pull = {
  number: number
  url?: string
  title?: string
  state?: "open" | "closed" | "merged"
  draft?: boolean
  review?: "approved" | "changes-requested" | "pending" | null
  /** Its last change, ISO 8601. */
  updatedAt?: string | null
  /** Its head branch. */
  head?: string
  /** Its head branch is in another repository. */
  fork?: boolean
  /** The login that opened it. */
  author?: string | null
  /** Each commit's author. */
  commits?: {
    login?: string | null
    email?: string | null
    name?: string | null
  }[]
}

/** The person running this, as the source-control `currentUser` op returned them. */
export type Me = { login?: string | null; emails?: string[] }

/** An issue as the tracker's `assignedIssues` op returned it. */
export type Assigned = {
  id: string
  title: string
  url: string
  state?: string
  description?: string | null
  priority?: Priority
  dueDate?: string | null
  /** When it was filed: an ISO date or timestamp. */
  createdAt?: string | null
  /** Who filed it, by name. */
  creator?: string | null
  /** Its tracker project, by name. */
  project?: string | null
  openSubIssues?: boolean
  pullRequests?: string[]
  /** Its pull requests, each read through the source-control `prAuthors` op. */
  pulls?: Pull[]
  blocks?: boolean
  /** It's in a tracker entry at `link` (read-only). */
  link?: boolean
}

/** A repository as a workspaces integration's `repositories` op returned it. */
export type Repository = {
  /** What `--workspaces-repository` takes for it. */
  name: string
  /** Its origin, `<host>/<owner>/<repo>`. */
  remote?: string | null
  /** Its main checkout on this machine. */
  path?: string | null
  /** It's the repository this session runs in. */
  current?: boolean
}

/** A workspace as a workspaces integration's `workspaces` op returned it. */
export type Workspace = {
  integration?: string
  id?: string
  name?: string
  branch?: string | null
  section?: string | null
  current?: boolean
  /** The repository it's in, by name, when it isn't this one. */
  repository?: string | null
  /** The issue the workspace app links to it, when it links one. */
  issue?: string | null
}

export type StartOptions = {
  /**
   * Every new workspace's section; null for none. Undefined: its issue's
   * priority's, or with no issue the current one's (none in another
   * repository, whose sections aren't this one's).
   */
  section?: string | null
  /** The sections already there, one of which is used when it's for the same. */
  sections?: string[]
  /** The workspaces open in another repository (`--workspaces-repository`). */
  otherRepository?: boolean
  byRank?: boolean
  ranks?: string[]
  /** How a workspace on an issue is named (`tickets.workspaceName`). */
  workspaceName?: string
  /** A teammate's pull request the work goes off (`plan --pr`). */
  pull?: Pull
  /** Onto that pull request's branch (`push`), or a new one made from it (`stack`). */
  pullBranch?: TeammatePrBranch
}

export type Start =
  | { action: "skip"; id: string; reason: string }
  | {
      action: "exists"
      id: string
      workspace: Workspace
      /** The ticket has no `> Branch:` line yet. */
      addLine: boolean
      /** The ticket hasn't been started, so it moves to in progress. */
      move: boolean
    }
  | {
      action: "start"
      id: string
      ticket: Ticket
      /** The new workspace's name. */
      name: string
      branch: string
      /** The branch came from the ticket's own `> Branch:` line. */
      exact: boolean
      section: string | null
      move: boolean
      /** The teammate's pull request it works off, and how. */
      pull?: Pull
      pullBranch?: TeammatePrBranch
    }

const CLOSED: Stage[] = ["done", "canceled"]

/** Whether a branch name carries the issue id (`sam/eng-12-fix-login`). */
export function namesTicket(branch: string, id: string): boolean {
  const words = (branch.split("/").at(-1) ?? "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
  const [prefix, number] = id.toLowerCase().split("-")
  return words.some((word, i) => word === prefix && words[i + 1] === number)
}

/** The open workspace on a ticket's branch, or on a branch naming it. */
export function workspaceOn(
  workspaces: Workspace[],
  id: string,
  branch: string | undefined,
): Workspace | undefined {
  return workspaces.find(
    (w) => w.branch && (w.branch === branch || namesTicket(w.branch, id)),
  )
}

/** `text` as a branch name's words, cut at a word to at most `limit` characters. */
export function slugify(text: string, limit: number): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
  if (slug.length <= limit) {
    return slug
  }
  // One character more, so a word that ends right at the limit stays whole.
  const cut = slug.slice(0, limit + 1)
  const end = cut.lastIndexOf("-")
  return end > 0 ? cut.slice(0, end) : slug.slice(0, limit)
}

/**
 * The branch for a new workspace: the ticket's `> Branch:` line exactly, else
 * the tracker's suggestion without its owner prefix (the workspace adds its
 * own), else the id and a slug of the title.
 */
export function branchFor(ticket: Ticket): { branch: string; exact: boolean } {
  const anchored = branchFromDescription(ticket.description)
  if (anchored) {
    return { branch: anchored, exact: true }
  }
  const suggested = ticket.branchName?.split("/").at(-1)?.trim()
  if (suggested) {
    return { branch: suggested, exact: false }
  }
  const slug = slugify(ticket.title ?? "", 40)
  return {
    branch: [ticket.id.toLowerCase(), slug].filter(Boolean).join("-"),
    exact: false,
  }
}

/**
 * A character that only separates a workspace name's parts: a space, one of
 * `/ | : , . · _ ~`, a hyphen, or an en or em dash.
 */
const SEPARATOR = "[\\s/|:,.·_~\\-\\u2013\\u2014]"

const SEPARATORS = `${SEPARATOR}*`

/**
 * The literal text glued to a placeholder from the left: one word or symbol
 * (`@` in `@{due}`, `due ` in `due {due}`) with the spaces after it, and no
 * separator, brace, or bracket. It belongs to the placeholder, so it drops
 * out with it.
 */
const GLUED = new RegExp(`[^${SEPARATOR.slice(1, -1)}{}()[\\]]+\\s*$`)

/** A bracketed part of a workspace name, `(…)` or `[…]`, with no brackets inside. */
const BRACKETED = /[([][^()[\]]*[)\]]/g

/** `text` with every regex metacharacter escaped. */
function escapeRegex(text: string): string {
  return text.replace(/[{}.*+?^$|()[\]\\-]/g, "\\$&")
}

/** `text` cut to at most `limit` characters, at a word when one ends in reach. */
export function cutAt(text: string, limit: number): string {
  if (text.length <= limit) {
    return text
  }
  // One character more, so a word that ends right at the limit stays whole.
  const cut = text.slice(0, limit + 1)
  const end = cut.lastIndexOf(" ")
  const kept = end > 0 ? cut.slice(0, end) : text.slice(0, limit)
  return kept.replace(new RegExp(`${SEPARATOR}+$`), "")
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
]

/**
 * A `YYYY-MM-DD` date (or a timestamp that starts with one) in `format`, made
 * of `YYYY`, `YY`, `MMM` (`Nov`), `MM`, `M`, `DD`, and `D`: `MM/DD` reads
 * `11/30`. Anything that isn't such a date comes back as it is.
 */
export function formatDate(date: string, format: string): string {
  const match = date.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!match) {
    return date
  }
  const [, year, month, day] = match
  const parts: Record<(typeof DATE_TOKENS)[number], string> = {
    YYYY: year,
    YY: year.slice(2),
    MMM: MONTHS[Number(month) - 1] ?? month,
    MM: month,
    M: String(Number(month)),
    DD: day,
    D: String(Number(day)),
  }
  return format.replace(
    new RegExp(DATE_TOKENS.join("|"), "g"),
    (token) => parts[token as keyof typeof parts],
  )
}

/** A workspace name's parts for an issue, before any form is applied. */
type NameValues = Record<
  "id" | "title" | "priority" | "category" | "due",
  string
>

function nameValues(ticket: Ticket, ranks: string[]): NameValues {
  return {
    id: ticket.id,
    title: ticket.title?.trim() ?? "",
    priority:
      ticket.priority && ticket.priority !== "none"
        ? rankName(ticket.priority, ranks)
        : "",
    category: ticket.category?.trim() ?? "",
    due: ticket.dueDate?.trim() ?? "",
  }
}

/** `template` filled in with `values`, dropping the parts that are empty. */
function fillName(template: string, values: NameValues): string {
  const fill = (key: string, form?: string): string => {
    const value = values[key as keyof NameValues]
    if (key === "due") {
      return value && form ? formatDate(value, form) : value.slice(0, 10)
    }
    if (form === "short") {
      return value.match(/(\d+)\D*$/)?.[1] ?? value
    }
    return form ? cutAt(value, Number(form)) : value
  }
  const empty = (text: string) => {
    const parts = [...text.matchAll(WORKSPACE_NAME_PLACEHOLDER)]
    return parts.length > 0 && parts.every(([, key, form]) => !fill(key, form))
  }
  // A part that drops out takes the word or symbol glued to it (`@{due}`,
  // `due {due}`), then the separator before that, or the one after it when it
  // comes first.
  const drop = (name: string, part: string): string => {
    let at = name.indexOf(part)
    if (at < 0) {
      return name
    }
    const glued = name.slice(0, at).match(GLUED)?.[0] ?? ""
    at -= glued.length
    const first = /^[\s([]*$/.test(name.slice(0, at))
    const pattern = escapeRegex(glued + part)
    return name.replace(
      new RegExp(first ? pattern + SEPARATORS : SEPARATORS + pattern),
      "",
    )
  }
  let name = template
  // A bracketed part whose placeholders are all empty goes whole, with the
  // words around them: `(due {due})` leaves nothing behind.
  for (const [group] of template.matchAll(BRACKETED)) {
    if (empty(group)) {
      name = drop(name, group)
    }
  }
  for (const [token] of template.matchAll(WORKSPACE_NAME_PLACEHOLDER)) {
    if (empty(token)) {
      name = drop(name, token)
    }
  }
  return name
    .replace(WORKSPACE_NAME_PLACEHOLDER, (_, key: string, form?: string) =>
      fill(key, form),
    )
    .replace(/\(\s*\)|\[\s*\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

/**
 * A workspace's name for an issue: `template` with its id (`{id:short}`: its
 * number), title, priority (the team's name for it, nothing for none),
 * category, and due date filled in, `{title:N}` and `{category:N}` cut to N
 * characters and `{due:FORMAT}` in that date format (`{due:MM/DD}`). A
 * part the issue doesn't have drops out with the separator before it, or the
 * one after it when it comes first, and so do the brackets it leaves empty:
 * `{priority}/{category}: {title}` with no category reads `P0: Fix it`. A
 * word or symbol glued to a part goes with it: `{id} @{due}: {title}` and
 * `{id} due {due}: {title}` with no due date both read `ENG-12: Fix it`. A
 * bracketed part with nothing filled in goes whole, its own words included:
 * `{title} (due {due:MMM D})` with no due date reads `Fix it`.
 */
export function workspaceName(
  ticket: Ticket,
  template: string = DEFAULT_WORKSPACE_NAME,
  ranks: string[] = DEFAULT_RANKS,
): string {
  return fillName(template, nameValues(ticket, ranks))
}

/** Stand-ins for the parts of a name that change: none can be in a real one. */
const STAND_INS = {
  title: "\uE000",
  priority: "\uE001",
  category: "\uE002",
  due: "\uE003",
} as const

/**
 * `name` without what doesn't tell one name's shape from another: runs of
 * spaces, empty brackets, and the spaces before a `:` or `,`.
 */
function looseName(name: string): string {
  return name
    .replace(/\(\s*\)|\[\s*\]/g, "")
    .replace(/\s+/g, " ")
    .replace(/ (?=[:,])/g, "")
    .trim()
}

/**
 * Whether `name` reads as `template` filled in for the issue `id`, whatever
 * its title, priority, category, and due date were then: the id where the
 * template puts it, and the template's own words and separators around the
 * rest. A name someone gave the workspace by hand doesn't, unless they kept
 * the template's shape. Without `{id}` in the template nothing tells the two
 * apart, so no name counts. What an earlier build left where a part dropped
 * out (a space before `:` or `,`, empty brackets) doesn't count against it:
 * `P1-4467 : Fix it` follows `{priority}-{id:short} ({due:M/D}): {title}`,
 * so sync renames it to `P1-4467: Fix it`.
 */
export function followsTemplate(
  name: string,
  id: string,
  template: string = DEFAULT_WORKSPACE_NAME,
): boolean {
  if (!/\{id[:}]/.test(template)) {
    return false
  }
  const loose = looseName(name)
  const keys = Object.keys(STAND_INS) as (keyof typeof STAND_INS)[]
  // Every combination of the parts that can drop out, the title included.
  for (let mask = 0; mask < 1 << keys.length; mask++) {
    const values: NameValues = {
      id,
      title: "",
      priority: "",
      category: "",
      due: "",
    }
    keys.forEach((key, i) => {
      values[key] = mask & (1 << i) ? STAND_INS[key] : ""
    })
    let pattern = escapeRegex(looseName(fillName(template, values)))
    for (const stand of Object.values(STAND_INS)) {
      pattern = pattern.replaceAll(stand, ".+?")
    }
    if (new RegExp(`^${pattern}$`).test(loose)) {
      return true
    }
  }
  return false
}

/**
 * A section's name with what people vary taken out: case, spaces,
 * punctuation, and emoji (`🔥 P0`, `[p0]`, and `P-0` are all `p0`). A name
 * with no letters or digits is only itself.
 */
function sectionKey(section: string): string {
  const name = section.trim().toLowerCase()
  return name.replace(/[^\p{L}\p{N}]+/gu, "") || name
}

/**
 * The rank a section is named for, however it's written: the team's name for
 * it, the tracker's own (`High` where the team says `P0`), or both
 * (`P0 - High`), with or without the word "priority". Any other word makes it
 * another section: `High touch` isn't `High`.
 */
function rankOfSection(
  section: string | null | undefined,
  ranks: string[],
): string | undefined {
  if (!section?.trim()) {
    return undefined
  }
  const key = sectionKey(section)
  // The team's own names first, so another rank's alias never takes one.
  return (
    ranks.find((rank) => sectionKey(rank) === key) ??
    ranks.find((rank, i) => {
      const [own, tracker] = [rank, DEFAULT_RANKS[i] ?? rank].map(sectionKey)
      return [own, tracker, own + tracker, tracker + own].some((name) =>
        [name, `${name}priority`, `priority${name}`].includes(key),
      )
    })
  )
}

/** The one of `sections` that `name` is, as the app spells it. */
function sectionNamed(name: string, sections: string[]): string | undefined {
  const exact = sections.find((s) => s.toLowerCase() === name.toLowerCase())
  return exact ?? sections.find((s) => sectionKey(s) === sectionKey(name))
}

/** The one of `sections` that's for `rank`, the closest to its name first. */
function sectionForRank(
  rank: string,
  ranks: string[],
  sections: string[],
): string | undefined {
  return (
    sectionNamed(rank, sections) ??
    sections.find((s) => rankOfSection(s, ranks) === rank)
  )
}

/** The sections in use in one repository; this one without `repository`. */
function sectionsOf(
  workspaces: Workspace[],
  repository?: string | null,
): string[] {
  return workspaces
    .filter((w) => (w.repository ?? null) === (repository ?? null))
    .map((w) => w.section?.trim() ?? "")
    .filter((section) => section !== "")
}

/**
 * The section for its issue's priority now, for a workspace that sits in
 * another priority's (where start-work filed it): the one of `sections` that's
 * for it, else a new one spelled the way the app spells the one it's in (a
 * lowercase `p0` beside `P0` would be a second section).
 */
function movedSection(
  ticket: Ticket,
  workspace: Workspace,
  ranks: string[],
  sections: string[],
): string | undefined {
  const sits = rankOfSection(workspace.section, ranks)
  const rank = rankName(ticket.priority, ranks)
  if (sits === undefined || sits === rank) {
    return undefined
  }
  const section = workspace.section?.trim()
  return (
    sectionForRank(rank, ranks, sections) ??
    (section !== sits && section === sits.toLowerCase()
      ? rank.toLowerCase()
      : rank)
  )
}

/** What sync does with this workspace's name once its issue may have changed. */
export type Refresh =
  | { action: "rename"; name: string; from: string; section?: string }
  | { action: "keep"; name: string }
  | { action: "leave"; name: string; reason: string }

/**
 * The name this workspace takes now: the template filled in for the issue as
 * it is, when the current name followed the template (so a new title,
 * priority, or due date shows), and left alone when someone named it by hand.
 * A workspace in the section named for a priority (where start-work files
 * it) moves to the one for the issue's priority now.
 * `earlier` are templates the repo used before: a name one of them gave
 * counts as the template's too, not as one given by hand.
 */
export function refreshName(
  ticket: Ticket,
  workspace: Workspace,
  template: string = DEFAULT_WORKSPACE_NAME,
  ranks: string[] = DEFAULT_RANKS,
  earlier: string[] = [],
  sections: string[] = [],
): Refresh {
  const current = workspace.name?.trim() ?? ""
  const name = workspaceName(ticket, template, ranks)
  const section = movedSection(ticket, workspace, ranks, sections)
  if (
    current !== name &&
    ![template, ...earlier].some((t) => followsTemplate(current, ticket.id, t))
  ) {
    return {
      action: "leave",
      name: current,
      reason: /\{id[:}]/.test(template)
        ? "named by hand"
        : "tickets.workspaceName has no {id}",
    }
  }
  if (current === name && !section) {
    return { action: "keep", name }
  }
  return {
    action: "rename",
    name,
    from: current,
    ...(section ? { section } : {}),
  }
}

export function describeRefresh(refresh: Refresh): string {
  switch (refresh.action) {
    case "keep":
      return `KEEP name="${refresh.name}"`
    case "leave":
      return `LEAVE name="${refresh.name}" reason="${refresh.reason}"`
    case "rename":
      return `RENAME name="${refresh.name}" from="${refresh.from}" section=${refresh.section === undefined ? "keep" : `"${refresh.section}"`}`
  }
}

/** An issue id from its tracker's key and number: `ENG-12`, or `#12`. */
function issueId(key: string, number: string): string {
  return key === "#" ? `#${number}` : `${key.toUpperCase()}-${number}`
}

/** The first issue id in `text` whose key is one of `keys`. */
function idIn(text: string, keys: string[]): string | undefined {
  const found = keys.flatMap((key) => {
    const pattern =
      key === "#" ? "(?<![\\w/])#(\\d+)" : `${escapeRegex(key)}[-_](\\d+)`
    const match = text.match(
      new RegExp(`(?<![A-Za-z0-9])${pattern}(?![A-Za-z0-9])`, "i"),
    )
    return match ? [{ at: match.index ?? 0, id: issueId(key, match[1]) }] : []
  })
  return found.sort((a, b) => a.at - b.at)[0]?.id
}

/**
 * The issue a workspace is on: the one sync recorded for its branch, else the
 * one its branch names, the one its app links to it, or the one its own name
 * gives, in full or as the number a template with `{id:short}` puts there
 * (`P1-4467: Fix it`). Several ids when that number fits more than one
 * tracker's key.
 */
export function issuesOf(
  workspace: Workspace,
  keys: string[],
  templates: string[],
  recorded?: string,
): string[] {
  const name = workspace.name?.trim() ?? ""
  const branch = workspace.branch?.split("/").at(-1) ?? ""
  const id =
    recorded ||
    idIn(branch, keys) ||
    idIn(workspace.issue ?? "", keys) ||
    idIn(name, keys)
  if (id) {
    return [id]
  }
  const numbers = new Set(name.match(/\d+/g) ?? [])
  return keys.flatMap((key) =>
    [...numbers]
      .map((number) => issueId(key, number))
      .filter((each) => templates.some((t) => followsTemplate(name, each, t))),
  )
}

export function rankName(
  priority: Priority | undefined,
  ranks: string[] = DEFAULT_RANKS,
): string {
  return ranks[PRIORITIES.indexOf(priority ?? "none")] ?? ranks.at(-1) ?? ""
}

function notStarted(ticket: Ticket): boolean {
  return ticket.stage === undefined || ticket.stage === "todo"
}

/**
 * The section of a new workspace on an issue: the one given, else the one
 * named for the issue's priority. An issue with no priority goes in none,
 * unless the team named that rank or `byRank` asks for it, so a tracker
 * without priorities doesn't file everything under "No priority". A section
 * already there for the same thing is used however it's written.
 */
function ticketSection(
  ticket: Ticket,
  options: StartOptions,
): string | null | undefined {
  if (!options.byRank && options.section !== undefined) {
    return givenSection(options)
  }
  const { ranks = DEFAULT_RANKS, sections = [] } = options
  const rank = rankName(ticket.priority, ranks)
  return !options.byRank && rank === DEFAULT_RANKS.at(-1)
    ? null
    : (sectionForRank(rank, ranks, sections) ?? rank)
}

/** `--section`'s, as the app spells it when it's there already. */
function givenSection({
  section,
  sections = [],
}: StartOptions): string | null | undefined {
  return section ? (sectionNamed(section, sections) ?? section) : section
}

/**
 * The section of a new workspace with no issue: the one given, else the
 * current workspace's, or none in another repository, whose sections aren't
 * this one's.
 */
function untrackedSection(
  workspaces: Workspace[],
  options: StartOptions,
): string | null {
  if (options.section !== undefined) {
    return givenSection(options) ?? null
  }
  if (options.otherRepository) {
    return null
  }
  const current = workspaces.find((w) => w.current)
  return (!current?.repository && current?.section?.trim()) || null
}

export function planStart(
  ticket: Ticket,
  workspaces: Workspace[],
  options: StartOptions = {},
): Start {
  if (ticket.missing || !ticket.title) {
    return { action: "skip", id: ticket.id, reason: "not found" }
  }
  if (ticket.stage && CLOSED.includes(ticket.stage)) {
    return { action: "skip", id: ticket.id, reason: ticket.stage }
  }
  const pull = options.pull
  if (pull) {
    const refused = workOff(pull)
    if (refused !== "yes") {
      return {
        action: "skip",
        id: ticket.id,
        reason: `pr-${refused} #${pull.number}`,
      }
    }
  }
  const anchored = branchFromDescription(ticket.description)
  const pullBranch = options.pullBranch ?? "stack"
  const onTheirs = pull && pullBranch === "push" ? pull.head : undefined
  const existing =
    (onTheirs && workspaces.find((w) => w.branch === onTheirs)) ||
    workspaceOn(workspaces, ticket.id, anchored)
  if (existing) {
    return {
      action: "exists",
      id: ticket.id,
      workspace: existing,
      addLine: !anchored,
      move: notStarted(ticket),
    }
  }
  return {
    action: "start",
    id: ticket.id,
    ticket,
    name: workspaceName(ticket, options.workspaceName, options.ranks),
    ...(pull ? branchOffPull(ticket, pull, pullBranch) : branchFor(ticket)),
    section: ticketSection(ticket, options) ?? null,
    move: notStarted(ticket),
    ...(pull ? { pull, pullBranch } : {}),
  }
}

/**
 * The branch for work off a teammate's pull request: theirs exactly to push
 * to it, else one of the person's own, as for any issue but never the
 * `> Branch:` line (their sync wrote theirs there) and never one that could
 * be taken for theirs, which a workspace would check out instead of making.
 */
export function branchOffPull(
  ticket: Ticket,
  pull: Pull,
  mode: TeammatePrBranch,
): { branch: string; exact: boolean } {
  if (mode === "push" && pull.head) {
    return { branch: pull.head, exact: true }
  }
  const own = branchFor({ ...ticket, description: null })
  const last = (branch?: string) => branch?.split("/").at(-1)?.toLowerCase()
  return last(own.branch) === last(pull.head)
    ? { branch: `${own.branch}-stacked`, exact: false }
    : { branch: own.branch, exact: false }
}

/** An address or login as compared: trimmed and lowercased. */
function same(a?: string | null, b?: string | null): boolean {
  return Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase())
}

/**
 * Whether the person (`me`) opened or worked on a pull request: its author's
 * login is theirs, or a commit's author is, by login or by email.
 */
export function isMine(pull: Pull, me: Me): boolean {
  const emails = me.emails ?? []
  return (
    same(pull.author, me.login) ||
    (pull.commits ?? []).some(
      (c) => same(c.login, me.login) || emails.some((e) => same(c.email, e)),
    )
  )
}

/**
 * Whether work can go off a pull request: `yes`, or why not: it's merged,
 * closed, or from a fork (its branch isn't in this repository to push to or
 * branch from).
 */
export function workOff(pull: Pull): "yes" | "merged" | "closed" | "fork" {
  if (pull.state === "merged" || pull.state === "closed") {
    return pull.state
  }
  if (pull.fork) {
    return "fork"
  }
  return pull.head ? "yes" : "closed"
}

/**
 * An issue's pull requests when every one is a teammate's: each read
 * (`pulls` holds one per `pullRequests` entry), none opened or worked on by
 * the person, and none with a workspace of theirs on its branch. Undefined
 * when any is theirs, or can't be told (unread, or no `me` to compare with):
 * work of theirs in flight, which stays out of the queue as before.
 */
export function teammatePulls(
  issue: Assigned,
  me: Me | undefined,
  workspaces: Workspace[],
): Pull[] | undefined {
  const pulls = issue.pulls ?? []
  const known = Boolean(me && (me.login || (me.emails ?? []).length > 0))
  if (
    !me ||
    !known ||
    pulls.length === 0 ||
    pulls.length < (issue.pullRequests ?? []).length
  ) {
    return undefined
  }
  const taken = pulls.some(
    (p) =>
      isMine(p, me) || workspaces.some((w) => w.branch && w.branch === p.head),
  )
  return taken ? undefined : pulls
}

/** Where a pull request stands, as a question shows it. */
export function pullState(pull: Pull): string {
  if (pull.state === "merged" || pull.state === "closed") {
    return pull.state
  }
  if (pull.draft) {
    return "draft"
  }
  return pull.review === "approved" || pull.review === "changes-requested"
    ? pull.review
    : "open"
}

export function describePull(id: string, pull: Pull): string {
  const updated = pull.updatedAt?.slice(0, 10) || "unknown"
  return `PR ${id} #${pull.number} state=${pullState(pull)} work-off=${workOff(pull)} author="${pull.author ?? "unknown"}" updated=${updated} head=${pull.head ?? "unknown"} "${pull.title ?? ""}" ${pull.url ?? ""}`.trimEnd()
}

/** What the new workspace's agent starts on: the issue, minus its link lines. */
export function agentPrompt(
  ticket: Ticket,
  pull?: Pull,
  mode: TeammatePrBranch = "stack",
): string {
  const body = withoutLinkLines(ticket.description ?? "")
  const head =
    `Work on issue ${ticket.id}: ${ticket.title}\n${ticket.url ?? ""}`.trim()
  const parts = [head, pull ? pullPrompt(pull, mode) : "", body]
  return `${parts.filter(Boolean).join("\n\n")}\n`
}

/** What the agent is told about the teammate's pull request it works off. */
export function pullPrompt(pull: Pull, mode: TeammatePrBranch): string {
  const author = pull.author ?? "a teammate"
  const what = `pull request #${pull.number}${pull.title ? ` "${pull.title}"` : ""}${pull.url ? ` (${pull.url})` : ""}`
  const where =
    mode === "push"
      ? `You're on its branch, ${pull.head}: every commit you push lands in ${author}'s pull request. Keep their commits as they are (never force-push, rebase, or squash the branch), and leave the pull request's title and description to them.`
      : `You're on a branch of your own made from theirs (${pull.head}): your work gets its own pull request, onto ${pull.head} rather than the base branch, and theirs changes only when they take it. Never push to ${pull.head}.`
  return [
    `This continues ${what}, opened by ${author} and worked on only by other people so far, not by you.`,
    where,
    `Before you change anything, read the pull request's description, its review comments and unresolved threads, and its CI checks (through the repo's source-control integration), and pick up from where they leave it. When you're done, tell ${author} what you changed.`,
  ].join(" ")
}

export function describeStart(start: Start, prompt?: string): string {
  if (start.action === "skip") {
    return `SKIP ${start.id} ${start.reason}`
  }
  const state = start.move ? "move" : "keep"
  if (start.action === "exists") {
    const line = start.addLine ? "add" : "keep"
    return `EXISTS ${start.id} workspace="${start.workspace.name ?? start.workspace.id}" branch=${start.workspace.branch} branch-line=${line} state=${state}`
  }
  const section = start.section === null ? "none" : `"${start.section}"`
  const promptPart = prompt ? ` prompt=${prompt}` : ""
  const pullPart = start.pull
    ? ` pr=${start.pull.number} pr-branch=${start.pullBranch ?? "stack"} pr-head=${start.pull.head}`
    : ""
  return `START ${start.id} "${start.ticket.title}" name="${start.name}" branch=${start.branch} exact=${start.exact ? "yes" : "no"} section=${section} state=${state}${pullPart}${promptPart}`
}

/** Untracked work in a new workspace, as `plan --title` decides it. */
export type Untracked =
  | {
      action: "start"
      title: string
      name: string
      branch: string
      section: string | null
    }
  | { action: "exists"; title: string; workspace: Workspace }

/**
 * Untracked work in a new workspace: named after its title, on a branch from
 * it (the integration adds its prefix), unless a workspace is on that branch.
 */
export function planUntracked(
  title: string,
  workspaces: Workspace[],
  options: StartOptions = {},
): Untracked {
  const branch = slugify(title, 60)
  if (!branch) {
    throw new UsageError(
      `the title \`${title}\` has no letters or digits to name a branch after`,
    )
  }
  const existing = workspaces.find(
    (w) => w.branch && w.branch.split("/").at(-1) === branch,
  )
  if (existing) {
    return { action: "exists", title: title.trim(), workspace: existing }
  }
  return {
    action: "start",
    title: title.trim(),
    name: title.trim(),
    branch,
    section: untrackedSection(workspaces, options),
  }
}

/** What an untracked workspace's agent starts on: the title and the notes. */
export function untrackedPrompt(title: string, notes: string): string {
  const body = notes.trim()
  const head = `Work on: ${title.trim()}`
  return body && body !== title.trim() ? `${head}\n\n${body}\n` : `${head}\n`
}

export function describeUntracked(start: Untracked, prompt?: string): string {
  if (start.action === "exists") {
    return `EXISTS "${start.title}" workspace="${start.workspace.name ?? start.workspace.id}" branch=${start.workspace.branch}`
  }
  const section = start.section === null ? "none" : `"${start.section}"`
  const promptPart = prompt ? ` prompt=${prompt}` : ""
  return `START "${start.title}" name="${start.name}" branch=${start.branch} exact=no section=${section} state=keep${promptPart}`
}

/** Work on an issue, or on untracked work, in this workspace instead of a new one. */
export type Reuse = {
  action: "reuse"
  /** Undefined for work with no issue. */
  ticket?: Ticket
  /** The workspace's new name. */
  name: string
  /** This worktree's branch now. */
  from: string
  branch: string
  /** The section to move this workspace to; null for none, undefined to keep it. */
  section?: string | null
  addLine: boolean
  move: boolean
}

/** The `<owner>/` a branch sits under, or nothing. */
function branchPrefix(branch: string): string {
  return branch.includes("/")
    ? branch.slice(0, branch.lastIndexOf("/") + 1)
    : ""
}

/**
 * The branch this worktree takes for an issue: its `> Branch:` line exactly;
 * this branch when it already names the issue; else the issue's branch under
 * this branch's owner prefix.
 */
export function reuseBranch(ticket: Ticket, from: string): string {
  const { branch, exact } = branchFor(ticket)
  if (exact) {
    return branch
  }
  return namesTicket(from, ticket.id) ? from : branchPrefix(from) + branch
}

/**
 * Whether this workspace can take the issue: not when it's closed, missing, or
 * another workspace is already on it. `workspaces` leaves this one out.
 */
export function planReuse(
  ticket: Ticket,
  workspaces: Workspace[],
  from: string,
  options: StartOptions = {},
): Exclude<Start, { action: "start" }> | Reuse {
  const start = planStart(ticket, workspaces, options)
  if (start.action !== "start") {
    return start
  }
  return {
    action: "reuse",
    ticket,
    name: start.name,
    from,
    branch: reuseBranch(ticket, from),
    section: options.byRank ? start.section : givenSection(options),
    addLine: !start.exact,
    move: start.move,
  }
}

/** Untracked work in this workspace: named after its title, on a branch from it. */
export function planRename(
  title: string,
  from: string,
  options: StartOptions = {},
): Reuse {
  const slug = slugify(title, 60)
  if (!slug) {
    throw new UsageError(
      `the title \`${title}\` has no letters or digits to name a branch after`,
    )
  }
  return {
    action: "reuse",
    name: title.trim(),
    from,
    branch: branchPrefix(from) + slug,
    section: givenSection(options),
    addLine: false,
    move: false,
  }
}

export function describeReuse(reuse: Reuse): string {
  const section =
    reuse.section === undefined
      ? "keep"
      : reuse.section === null
        ? "none"
        : `"${reuse.section}"`
  const head = reuse.ticket
    ? `REUSE ${reuse.ticket.id} "${reuse.ticket.title}"`
    : `REUSE "${reuse.name}"`
  const issue = reuse.ticket
    ? ` branch-line=${reuse.addLine ? "add" : "keep"} state=${reuse.move ? "move" : "keep"}`
    : ""
  return `${head} branch=${reuse.from} -> ${reuse.branch} name="${reuse.name}" section=${section}${issue}`
}

/** A value as one single-quoted shell word. */
function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

/**
 * Renames this worktree's branch, refusing when it's pushed (its remote branch
 * and pull request would stay behind under the old name) or the name is taken.
 * `command` is a stacking integration's `rename` op, run with `<name>` filled
 * in so the tool's record of the branch follows it; without one, plain git.
 */
export function renameBranch(
  reuse: Reuse,
  cwd?: string,
  command?: string,
): string {
  const who = reuse.ticket?.id ?? "workspace"
  if (reuse.branch === reuse.from) {
    return `KEPT branch=${reuse.branch}`
  }
  const git = (...args: string[]) => run("git", args, cwd)
  if (
    git("rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}")
      .status === 0
  ) {
    return `FAILED ${who} ${reuse.from} is already pushed; renaming it would leave its remote branch and pull request behind`
  }
  if (
    git("show-ref", "--verify", "--quiet", `refs/heads/${reuse.branch}`)
      .status === 0
  ) {
    return `FAILED ${who} a branch named ${reuse.branch} already exists`
  }
  const renamed = command
    ? run(
        "sh",
        ["-c", command.replaceAll("<name>", shellQuote(reuse.branch))],
        cwd,
      )
    : git("branch", "-m", reuse.branch)
  return renamed.status === 0
    ? `RENAMED branch=${reuse.branch}`
    : `FAILED ${who} ${(renamed.stderr || renamed.stdout).trim()}`
}

/** Branches checked out in the repo's git worktrees, as workspaces. */
export function gitWorktrees(porcelain: string): Workspace[] {
  const blocks = porcelain.split("\n\n")
  return blocks.flatMap((block) => {
    const [worktree] = worktreePaths(block)
    const branch = block
      .split("\n")
      .find((line) => line.startsWith("branch refs/heads/"))
      ?.slice("branch refs/heads/".length)
    return worktree && branch
      ? [{ integration: "git", id: worktree, name: worktree, branch }]
      : []
  })
}

/** The branches checked out in this repo's worktrees, or in those of the one at `cwd`. */
function listWorktrees(cwd?: string): Workspace[] {
  const result = run("git", ["worktree", "list", "--porcelain"], cwd)
  return result.status === 0 ? gitWorktrees(result.stdout) : []
}

/**
 * The git worktrees of every other repository with a checkout here, so work
 * started in a plain worktree there counts as started too.
 */
function otherWorktrees(repositories: Repository[]): Workspace[] {
  return repositories
    .filter((r) => !r.current && r.path && fs.existsSync(r.path))
    .flatMap((r) =>
      listWorktrees(r.path ?? undefined).map((w) => ({
        ...w,
        repository: r.name,
      })),
    )
}

/**
 * Each of `branches` that a checkout in `roots` has as a local branch with
 * commits no remote has: work of the person's own, not pushed yet, though
 * nothing has the branch checked out. As workspaces on those branches, so
 * a teammate's pull request on one counts as the person's work in flight.
 */
export function unpushedBranches(
  branches: string[],
  roots: (string | undefined)[],
): Workspace[] {
  const found = new Map<string, Workspace>()
  for (const root of roots) {
    for (const branch of new Set(branches)) {
      if (found.has(branch)) {
        continue
      }
      const ahead = run(
        "git",
        ["rev-list", "--count", `refs/heads/${branch}`, "--not", "--remotes"],
        root,
      )
      if (ahead.status === 0 && Number(ahead.stdout.trim()) > 0) {
        found.set(branch, {
          integration: "git",
          name: `local branch ${branch}, not pushed`,
          branch,
        })
      }
    }
  }
  return [...found.values()]
}

/** The head branches of every pull request read for `items`. */
function pullHeads(items: { pulls?: Pull[] }[]): string[] {
  return items.flatMap((i) =>
    (i.pulls ?? []).flatMap((p) =>
      typeof p?.head === "string" && p.head ? [p.head] : [],
    ),
  )
}

/** The title carries the team's blocker mark (`tickets.blockerMark`). */
export function isBlocker(issue: Assigned, mark?: string): boolean {
  return Boolean(mark && issue.title.includes(mark))
}

/** A date as ms, or undefined when there's none or it can't be read. */
function timeOf(date?: string | null): number | undefined {
  const at = date ? Date.parse(date) : Number.NaN
  return Number.isNaN(at) ? undefined : at
}

/**
 * Where an issue stands on a `tickets.queueOrder` key, the lowest taken
 * first, or undefined when it has no due date or no filing date it can read.
 */
function rankOn(
  key: QueueOrderKey,
  issue: Assigned,
  mark?: string,
): number | string | undefined {
  const urgency = PRIORITIES.indexOf(issue.priority ?? "none")
  const due = timeOf(issue.dueDate)
  const filed = timeOf(issue.createdAt)
  switch (key) {
    case "blocker":
      return isBlocker(issue, mark) ? 0 : 1
    case "blocks":
      return issue.blocks ? 0 : 1
    case "most-urgent":
      return urgency
    case "least-urgent":
      return -urgency
    case "earliest-due":
      return due
    case "latest-due":
      return due === undefined ? undefined : -due
    case "newest":
      return filed === undefined ? undefined : -filed
    case "oldest":
      return filed
  }
}

/**
 * How two issues compare on one `tickets.queueOrder` key, the one to take
 * first below zero. An issue with no due date or no filing date it can read
 * comes after those with one, whichever way round the key takes them.
 */
function compareBy(
  key: QueueOrderKey,
  a: Assigned,
  b: Assigned,
  mark?: string,
): number {
  const [x, y] = [rankOn(key, a, mark), rankOn(key, b, mark)]
  if (x === undefined || y === undefined) {
    return Number(x === undefined) - Number(y === undefined)
  }
  return x < y ? -1 : x > y ? 1 : 0
}

/**
 * Tickets with no work started on them yet, in the order to pick them up:
 * by each of `order`'s keys in turn (`tickets.queueOrder`; default the
 * ones whose title carries the blocker mark `mark` first, since they stop a
 * customer, then most urgent first, then the most recently filed). Issues every
 * key ties on keep the order they came in. One with open sub-issues is left
 * out (they're what gets worked on), and so is one with a workspace on its
 * branch or a pull request, unless with `teammatePrs` its pull requests are
 * all teammates' (`teammatePulls`).
 */
export function queue(
  issues: Assigned[],
  workspaces: Workspace[],
  mark?: string,
  options: {
    linked?: boolean
    order?: QueueOrderKey[]
    /** Also list issues whose pull requests are all teammates' (`teammatePulls`). */
    teammatePrs?: boolean
    me?: Me
  } = {},
): Assigned[] {
  const order = options.order ?? DEFAULT_QUEUE_ORDER
  return issues
    .filter(
      (issue) =>
        (options.linked !== false || !issue.link) &&
        !issue.openSubIssues &&
        ((issue.pullRequests ?? []).length === 0 ||
          (options.teammatePrs === true &&
            teammatePulls(issue, options.me, workspaces) !== undefined)) &&
        !workspaceOn(
          workspaces,
          issue.id,
          branchFromDescription(issue.description),
        ),
    )
    .sort((a, b) => {
      for (const key of order) {
        const by = compareBy(key, a, b, mark)
        if (by !== 0) {
          return by
        }
      }
      return 0
    })
}

/** `--priority urgent,P0` as priorities, by name or by rank name. */
export function parsePriorities(
  value: string,
  ranks: string[] = DEFAULT_RANKS,
): Priority[] {
  const names = value
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean)
  return names.map((name) => {
    const found = priorityNamed(name, ranks)
    if (!found) {
      throw new UsageError(
        `unknown priority \`${name}\` (use ${[...new Set([...PRIORITIES, ...ranks])].join(", ")})`,
      )
    }
    return found
  })
}

export function describeTicket(
  issue: Assigned,
  ranks?: string[],
  mark?: string,
): string {
  const state = issue.state ? ` [${issue.state}]` : ""
  const blocker = isBlocker(issue, mark) ? " blocker" : ""
  const blocks = issue.blocks ? " blocks-other-work" : ""
  const filed = issue.createdAt?.slice(0, 10) || "unknown"
  const by = issue.creator ? ` by="${issue.creator}"` : ""
  return `TICKET ${issue.id} "${rankName(issue.priority, ranks)}" due=${issue.dueDate ?? "none"} filed=${filed}${by}${state}${blocker}${blocks} "${issue.title}" ${issue.url}`
}

/**
 * Where an issue's work lands: the repository picked for it and why, or
 * `unsure` with the ones it might be (none when nothing points anywhere).
 */
export type RepositoryPick =
  | {
      repository: Repository
      from: "only" | "named" | "project" | "code"
    }
  | { from: "unsure"; candidates: Repository[] }

/** The names an issue may call a repository by, lowercased. */
function repositoryKeys(repository: Repository): string[] {
  const base = (p?: string | null) =>
    p
      ? (p
          .replace(/[/\\]+$/, "")
          .split(/[/\\]/)
          .pop() ?? "")
      : ""
  const remote = repository.remote?.replace(/\.git$/, "") ?? ""
  const ownerRepo = remote.split("/").slice(-2).join("/")
  return [
    repository.name,
    base(repository.name),
    base(repository.path),
    base(remote),
    ownerRepo.includes("/") ? ownerRepo : "",
  ]
    .map((k) => k.trim().toLowerCase())
    .filter((k, i, all) => k.length >= 3 && all.indexOf(k) === i)
}

/** The text names the key as a word of its own (`noah-server`, not `noah-server-2`). */
function names(text: string, key: string): boolean {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return new RegExp(`(^|[^\\w-])${escaped}($|[^\\w-])`, "i").test(text)
}

/** The text with its links taken out: where they point is no sign of where the work lands. */
function withoutUrls(text: string): string {
  return text.replace(/[a-z][\w+.-]*:\/\/\S+/gi, " ")
}

/** Repo-relative paths the text names (`src/scenarios/bottle.ts`), links left out. */
export function namedPaths(text: string): string[] {
  const found =
    withoutUrls(text).match(/(?<![\w.@/-])[\w.@-]+(?:\/[\w.@-]+)+/g) ?? []
  return [
    ...new Set(
      found
        .map((p) => p.replace(/^\.\//, "").replace(/[.]+$/, ""))
        .filter((p) => /[a-z]/i.test(p)),
    ),
  ]
}

/**
 * The repository an issue's work lands in, from the issue itself: the one
 * repository it names; else the one the config maps its tracker project to
 * (`tickets.repositories`); else the one checkout where the paths it names
 * exist. With one repository there's nothing to pick. Anything else is
 * `unsure`, never this one by default: the person is asked.
 */
export function pickRepository(
  issue: Pick<Assigned, "title" | "description" | "project">,
  repositories: Repository[],
  mapping: Map<string, string> = new Map(),
  exists: (file: string) => boolean = fs.existsSync,
): RepositoryPick {
  if (repositories.length === 1) {
    return { repository: repositories[0], from: "only" }
  }
  const text = withoutUrls(
    `${issue.title}\n${withoutLinkLines(issue.description ?? "")}`,
  )
  const named = repositories.filter((r) =>
    repositoryKeys(r).some((key) => names(text, key)),
  )
  if (named.length === 1) {
    return { repository: named[0], from: "named" }
  }
  const mapped = issue.project
    ? mapping.get(issue.project.trim().toLowerCase())
    : undefined
  const byProject = mapped
    ? repositories.find((r) => repositoryKeys(r).includes(mapped.toLowerCase()))
    : undefined
  if (byProject) {
    return { repository: byProject, from: "project" }
  }
  const paths = namedPaths(text)
  const pool = named.length > 0 ? named : repositories
  const hits = pool
    .filter((r) => r.path)
    .map((r) => ({
      repository: r,
      count: paths.filter((p) => exists(path.join(r.path as string, p))).length,
    }))
    .filter((h) => h.count > 0)
    .sort((a, b) => b.count - a.count)
  if (hits.length === 1 || (hits.length > 1 && hits[0].count > hits[1].count)) {
    return { repository: hits[0].repository, from: "code" }
  }
  return { from: "unsure", candidates: named }
}

/** A pick as the TICKET line's end: `repo="<name>" from=<why> [here]`, or `repo=?`. */
export function describeRepository(pick: RepositoryPick): string {
  if (pick.from === "unsure") {
    const candidates = pick.candidates.map((r) => r.name).join(",")
    return ` repo=?${candidates ? ` candidates="${candidates}"` : ""}`
  }
  const here = pick.repository.current ? " here" : ""
  return ` repo="${pick.repository.name}" from=${pick.from}${here}`
}

/**
 * The repository `name` gives: the one called that, else the only one whose
 * remote or path it fits (`web` for `acme/web`).
 */
export function findRepository(
  name: string,
  repositories: Repository[],
): Repository {
  const key = name.trim().toLowerCase()
  const exact = repositories.filter((r) => r.name.trim().toLowerCase() === key)
  const found =
    exact.length > 0
      ? exact
      : repositories.filter((r) => repositoryKeys(r).includes(key))
  if (found.length !== 1) {
    throw new UsageError(
      `${found.length === 0 ? "no repository is" : "more than one repository is"} named \`${name}\` (there are: ${repositories.map((r) => r.name).join(", ")})`,
    )
  }
  return found[0]
}

/** Where new workspaces open, and whose config says how work starts there. */
export type Target = {
  name: string
  /** Its checkout on this machine. */
  path?: string
  /** It's the repository this session runs in. */
  here: boolean
  /** The checkout whose config applies: its own, or this one's. */
  configRoot: string
  /** Why this repository's config stands in for its own. */
  problem?: string
  /** What its own config branches from; undefined for its default branch. */
  base?: string
}

/**
 * The repository `--workspaces-repository` names, with its own config when
 * its checkout has a valid one, else this repository's (at `root`). The base
 * branch never falls back that way: this one's says nothing about another.
 */
export function targetOf(
  name: string,
  repositories: Repository[],
  root: string,
): Target {
  if (repositories.length === 0) {
    return {
      name,
      here: false,
      configRoot: root,
      problem: "no repositories were listed to find its checkout in",
    }
  }
  const found = findRepository(name, repositories)
  const read = repositoryConfig(found.current ? root : found.path)
  const own = "config" in read
  const base = own ? getAt(read.config, "repo.baseBranch") : undefined
  return {
    name: found.name,
    ...(found.path ? { path: found.path } : {}),
    here: found.current === true,
    configRoot: own ? read.root : root,
    ...(own ? {} : { problem: read.problem }),
    ...(typeof base === "string" ? { base } : {}),
  }
}

export function describeTarget(target: Target): string {
  const at = target.path ? `"${target.path}"` : "none"
  const why = target.problem ? ` reason=${JSON.stringify(target.problem)}` : ""
  const here = target.here ? " here" : ""
  return `REPOSITORY "${target.name}" path=${at} config=${target.problem ? "this" : "own"} base=${target.base ?? "default"}${here}${why}`
}

const SWITCHES = new Set([
  "all-repositories",
  "no-linked",
  "no-teammate-prs",
  "section-by-rank",
  "no-section",
  "yes",
])

type Args = Flags

/**
 * The priorities' names: `--ranks`, else `tickets.ranks` in the config at
 * `root`, else the defaults.
 */
function ranksOf(args: Args, root = repoRoot()): string[] {
  const ranks = args
    .get("ranks")
    ?.split(",")
    .map((r) => r.trim())
  if (!ranks) {
    return readRules(root).ranks ?? DEFAULT_RANKS
  }
  const problem = ranksProblem(ranks)
  if (problem) {
    throw new UsageError(`--ranks ${problem}`)
  }
  return ranks
}

/**
 * The section flags, of which at most one is given, with the names the config
 * at `root` gives workspaces and priorities.
 */
function placement(args: Args, root = repoRoot()): StartOptions {
  const given = ["section", "section-by-rank", "no-section"].filter((f) =>
    args.has(f),
  )
  if (given.length > 1) {
    throw new UsageError(`pass one of ${given.map((f) => `--${f}`).join(", ")}`)
  }
  return {
    section: args.has("no-section") ? null : args.get("section"),
    byRank: args.has("section-by-rank"),
    ranks: ranksOf(args, root),
    workspaceName: readRules(root).workspaceName,
  }
}

/** The entries of `repositories` that have a name. */
function namedRepositories(repositories: Repository[] = []): Repository[] {
  return repositories.filter(
    (r) => typeof r?.name === "string" && r.name.trim() !== "",
  )
}

/**
 * The person as `currentUser` read them, with the email their commits here
 * carry (`git config user.email`) added; undefined when nothing was read.
 */
function whoAmI(me: Me | undefined): Me | undefined {
  if (!me || typeof me !== "object") {
    return undefined
  }
  const local = run("git", ["config", "user.email"]).stdout.trim()
  const emails = [
    ...(Array.isArray(me.emails) ? me.emails : []),
    ...(local ? [local] : []),
  ].filter((e) => typeof e === "string" && e.trim() !== "")
  return { login: me.login ?? null, emails }
}

/** `--pr-branch`, else `tickets.teammatePrBranch`, else `stack`. */
function pullBranchOf(args: Args): TeammatePrBranch {
  const given = args.get("pr-branch")
  if (given === undefined) {
    return readRules(repoRoot()).teammatePrBranch ?? "stack"
  }
  if (!TEAMMATE_PR_BRANCHES.includes(given as never)) {
    throw new UsageError("--pr-branch takes `stack` or `push`")
  }
  return given as TeammatePrBranch
}

/** The pull request `--pr <n>` names, among the one ticket's `pulls`. */
function pullOf(args: Args, tickets: Ticket[]): Pull | undefined {
  if (!args.has("pr")) {
    if (args.has("pr-branch")) {
      throw new UsageError("--pr-branch goes with --pr")
    }
    return undefined
  }
  const number = Number(String(args.get("pr")).replace(/^[#!]/, ""))
  if (!Number.isInteger(number) || number <= 0) {
    throw new UsageError("--pr takes a pull request's number")
  }
  if (tickets.length !== 1) {
    throw new UsageError(
      `--pr works off one ticket's pull request, and <file> has ${tickets.length}`,
    )
  }
  const pull = (tickets[0].pulls ?? []).find((p) => p?.number === number)
  if (!pull) {
    throw new UsageError(
      `#${number} isn't in ${tickets[0].id}'s "pulls": read it with the source-control prAuthors op and add it`,
    )
  }
  return pull
}

function plan(args: Args): void {
  const file = requiredFlag(args, "input")
  const input = readJson<{
    tickets?: Ticket[]
    workspaces?: Workspace[]
    repositories?: Repository[]
    me?: Me
  }>(file)
  const target = args.has("workspaces-repository")
    ? targetOf(
        requiredFlag(args, "workspaces-repository"),
        namedRepositories(input.repositories),
        repoRoot(),
      )
    : undefined
  const elsewhere = target !== undefined && !target.here
  const pull = pullOf(args, input.tickets ?? [])
  const options: StartOptions = {
    ...placement(args, target?.configRoot),
    otherRepository: elsewhere,
    sections: sectionsOf(
      input.workspaces ?? [],
      elsewhere ? target.name : undefined,
    ),
    ...(pull ? { pull, pullBranch: pullBranchOf(args) } : {}),
  }
  const workspaces = [
    ...(input.workspaces ?? []),
    ...listWorktrees(),
    ...(elsewhere && target.path ? listWorktrees(target.path) : []),
  ]
  const heading = target ? [describeTarget(target)] : []
  const prompts =
    args.get("prompts") ?? path.join(path.dirname(file), "prompts")
  if (args.has("title")) {
    if (options.byRank || pull || (input.tickets ?? []).length > 0) {
      throw new UsageError(
        "--title takes no tickets in --input, no --section-by-rank, and no --pr",
      )
    }
    const title = requiredFlag(args, "title")
    const start = planUntracked(title, workspaces, options)
    if (start.action !== "start") {
      console.log([...heading, describeUntracked(start)].join("\n"))
      return
    }
    const notes = args.get("notes")
    const prompt = path.join(prompts, `${start.branch}.md`)
    fs.mkdirSync(prompts, { recursive: true })
    fs.writeFileSync(
      prompt,
      untrackedPrompt(title, notes ? fs.readFileSync(notes, "utf8") : ""),
    )
    console.log([...heading, describeUntracked(start, prompt)].join("\n"))
    return
  }
  const me = whoAmI(input.me)
  // A teammate's pull request is only offered when no checkout here has its
  // branch with commits of the person's own, unpushed.
  const unpushed = unpushedBranches(pullHeads(input.tickets ?? []), [
    undefined,
    ...(elsewhere && target.path ? [target.path] : []),
  ])
  const lines = (input.tickets ?? []).flatMap((ticket) => {
    const start = planStart(ticket, workspaces, options)
    if (start.action !== "start") {
      return [describeStart(start)]
    }
    const prompt = path.join(prompts, `${start.id}.md`)
    fs.mkdirSync(prompts, { recursive: true })
    fs.writeFileSync(
      prompt,
      agentPrompt(start.ticket, start.pull, start.pullBranch),
    )
    // Without --pr, a teammate's pull requests on the issue, to offer.
    const offered = start.pull
      ? []
      : (teammatePulls(
          { ...ticket, title: ticket.title ?? "", url: ticket.url ?? "" },
          me,
          [...workspaces, ...unpushed],
        ) ?? [])
    return [
      describeStart(start, prompt),
      ...offered.map((p) => describePull(start.id, p)),
    ]
  })
  console.log([...heading, ...lines].join("\n"))
}

function reuse(args: Args): void {
  const options = placement(args)
  const from = run("git", ["branch", "--show-current"]).stdout.trim()
  if (!from) {
    throw new UsageError("HEAD is detached: check out this workspace's branch")
  }
  let planned: ReturnType<typeof planReuse>
  if (args.has("title")) {
    if (args.has("input") || options.byRank) {
      throw new UsageError("--title takes no --input or --section-by-rank")
    }
    planned = planRename(requiredFlag(args, "title"), from, options)
  } else {
    const input = readJson<{ tickets?: Ticket[]; workspaces?: Workspace[] }>(
      requiredFlag(args, "input"),
    )
    const tickets = input.tickets ?? []
    if (tickets.length !== 1) {
      throw new UsageError(
        `reuse takes exactly one ticket, got ${tickets.length}`,
      )
    }
    // Every workspace but this one: its own branch is the one checked out here.
    const others = [...(input.workspaces ?? []), ...listWorktrees()].filter(
      (w) => !w.current && w.branch !== from,
    )
    planned = planReuse(tickets[0], others, from, {
      ...options,
      sections: sectionsOf(input.workspaces ?? []),
    })
  }
  if (planned.action !== "reuse") {
    console.log(describeStart(planned))
    return
  }
  console.log(describeReuse(planned))
  if (args.has("yes")) {
    const line = renameBranch(planned, undefined, args.get("rename"))
    console.log(line)
    if (line.startsWith("FAILED")) {
      process.exitCode = 1
    }
  }
}

function name(args: Args): void {
  const input = readJson<{
    ticket?: Ticket
    workspace?: Workspace
    sections?: string[]
  }>(requiredFlag(args, "input"))
  if (!input.ticket?.id || typeof input.workspace?.name !== "string") {
    throw new UsageError(
      'name takes {"ticket": {"id", ...}, "workspace": {"name", "section"}}',
    )
  }
  const root = repoRoot()
  const template = readRules(root).workspaceName ?? DEFAULT_WORKSPACE_NAME
  const moves = getAt(neededConfig(root), "sync.moveWorkspaceSection") === true
  const workspace = moves
    ? input.workspace
    : { ...input.workspace, section: null }
  console.log(
    describeRefresh(
      refreshName(
        input.ticket,
        workspace,
        template,
        ranksOf(args),
        [],
        input.sections,
      ),
    ),
  )
}

/** An issue as `names` and `sections` take it: one whose read failed says so in `error`. */
export type ReadTicket = Omit<Ticket, "priority"> & {
  priority?: Priority | null
  error?: string
}

/** How workspaces are named in one repository. */
export type Naming = {
  template: string
  ranks: string[]
  /** Templates it used before. */
  earlier: string[]
}

type Named = {
  integration?: string
  id?: string
  repository?: string
  issue?: string
}

/** What both plans say besides the changes themselves. */
type Plan = {
  /** Issues to read before every workspace can be decided. */
  read: string[]
  /** How many already fit. */
  keep: number
  skip: (Named & { name: string; reason: string })[]
}

/** A workspace to change, and how its issue closed when it did. */
type Changed = Named & { closed?: Stage }

export type NamesPlan = Plan & {
  rename: (Changed & { from: string; name: string })[]
}

export type SectionsPlan = Plan & {
  /** `name` is the workspace's own, which stays as it is. */
  move: (Changed & {
    name: string
    /** The section it's in; null for none. */
    from: string | null
    section: string
  })[]
}

/** `ticket`, refused when it leaves out something `template` would drop. */
function completeTicket(ticket: ReadTicket, template: string): Ticket {
  const used = [...template.matchAll(WORKSPACE_NAME_PLACEHOLDER)].map(
    ([, key]) => key,
  )
  const fields = { priority: "priority", category: "category", due: "dueDate" }
  for (const [key, field] of Object.entries(fields)) {
    if (used.includes(key) && !(field in ticket)) {
      throw new UsageError(
        `ticket ${ticket.id} has no "${field}", which its workspace's name or section uses: give what the issue says, or null when it has none`,
      )
    }
  }
  const priority = ticket.priority ?? "none"
  if (!PRIORITIES.includes(priority)) {
    throw new UsageError(
      `ticket ${ticket.id} has priority "${priority}": use one of ${PRIORITIES.join(", ")}`,
    )
  }
  return { ...ticket, priority }
}

/** Says what each workspace's change is, once its issue is read. */
type Decide<T> = {
  /** Why nothing the issue says could change this workspace. */
  settled: (workspace: Workspace, naming: Naming) => string | undefined
  /** The same, for what takes knowing which issue it's on. */
  settledFor?: (
    workspace: Workspace,
    naming: Naming,
    id: string,
  ) => string | undefined
  /** The template whose fields the ticket must give. */
  uses: (naming: Naming) => string
  /** Its change, why the issue calls for none, or undefined when it fits. */
  change: (
    ticket: Ticket,
    workspace: Workspace,
    naming: Naming,
  ) => T | string | undefined
}

/**
 * Finds each workspace's issue and decides its change. One that nothing in
 * its issue could change is skipped without reading it.
 */
function planEach<T extends object>(
  workspaces: Workspace[],
  tickets: ReadTicket[],
  keys: string[],
  namingOf: (workspace: Workspace) => Naming,
  recordedOf: (workspace: Workspace) => string | undefined,
  { settled, settledFor, uses, change }: Decide<T>,
): { plan: Plan; changes: (Changed & T)[] } {
  const read = new Set<string>()
  const plan: Plan = { read: [], keep: 0, skip: [] }
  const changes: (Changed & T)[] = []
  for (const workspace of workspaces) {
    const name = workspace.name?.trim() ?? ""
    const about: Named = {
      integration: workspace.integration,
      id: workspace.id,
      ...(workspace.repository ? { repository: workspace.repository } : {}),
    }
    const skip = (reason: string, issue?: string) =>
      plan.skip.push({ ...about, ...(issue ? { issue } : {}), name, reason })
    const naming = namingOf(workspace)
    const why = settled(workspace, naming)
    if (why) {
      skip(why)
      continue
    }
    const templates = [naming.template, ...naming.earlier]
    const ids = issuesOf(workspace, keys, templates, recordedOf(workspace))
    if (ids.length !== 1) {
      skip(
        ids.length === 0
          ? "no issue found"
          : `could be any of ${ids.join(", ")}`,
      )
      continue
    }
    const [id] = ids
    const whyFor = settledFor?.(workspace, naming, id)
    if (whyFor) {
      skip(whyFor, id)
      continue
    }
    const ticket = tickets.find((t) => t.id.toLowerCase() === id.toLowerCase())
    if (ticket?.error) {
      skip(`couldn't read ${id}: ${ticket.error}`, id)
      continue
    }
    if (ticket?.missing) {
      skip(`the tracker has no ${id}`, id)
      continue
    }
    if (!ticket?.title?.trim()) {
      read.add(id)
      continue
    }
    const changed = change(
      completeTicket(ticket, uses(naming)),
      workspace,
      naming,
    )
    if (!changed) {
      plan.keep++
      continue
    }
    if (typeof changed === "string") {
      skip(changed, id)
      continue
    }
    changes.push({
      ...about,
      issue: id,
      ...changed,
      ...(ticket.stage && CLOSED.includes(ticket.stage)
        ? { closed: ticket.stage }
        : {}),
    })
  }
  return { plan: { ...plan, read: [...read] }, changes }
}

/**
 * What each workspace's name becomes, by `refreshName`'s rule. Its section is
 * `planSections`' to say.
 */
export function planNames(
  workspaces: Workspace[],
  tickets: ReadTicket[],
  keys: string[],
  namingOf: (workspace: Workspace) => Naming,
  recordedOf: (workspace: Workspace) => string | undefined = () => undefined,
): NamesPlan {
  const { plan, changes } = planEach(
    workspaces,
    tickets,
    keys,
    namingOf,
    recordedOf,
    {
      settled: ({ id, name }) =>
        name?.trim() && name.trim() === id
          ? "a git worktree is known by its path and has no name to change"
          : undefined,
      settledFor: ({ name }, { template, earlier }, id) => {
        const templates = [template, ...earlier]
        if (templates.some((t) => followsTemplate(name?.trim() ?? "", id, t))) {
          return undefined
        }
        return templates.some((t) => /\{id[:}]/.test(t))
          ? "named by hand"
          : "tickets.workspaceName has no {id}"
      },
      uses: ({ template }) => template,
      change: (ticket, workspace, { template, ranks, earlier }) => {
        const refresh = refreshName(
          ticket,
          { ...workspace, section: null },
          template,
          ranks,
          earlier,
        )
        return refresh.action === "rename"
          ? { from: refresh.from, name: refresh.name }
          : undefined
      },
    },
  )
  return { ...plan, rename: changes }
}

/**
 * The priority section each workspace belongs in. One in another priority's
 * section moves, and one in no section goes where start-work would file it,
 * unless its issue has no priority. Any other section is where someone put
 * it. Its name doesn't matter, so one named by hand moves too.
 */
export function planSections(
  workspaces: Workspace[],
  tickets: ReadTicket[],
  keys: string[],
  namingOf: (workspace: Workspace) => Naming,
  recordedOf: (workspace: Workspace) => string | undefined = () => undefined,
): SectionsPlan {
  // Sections this run makes, by repository, so two moves to one priority
  // never spell it two ways.
  const made = new Map<string, string[]>()
  const { plan, changes } = planEach(
    workspaces,
    tickets,
    keys,
    namingOf,
    recordedOf,
    {
      settled: ({ id, name, section }, { ranks }) => {
        if (name?.trim() && name.trim() === id) {
          return "a git worktree has no sidebar section"
        }
        // Not listed isn't none: it may be in one someone chose.
        if (section === undefined) {
          return "its section isn't known"
        }
        return section?.trim() && rankOfSection(section, ranks) === undefined
          ? "in a section that isn't a priority's"
          : undefined
      },
      uses: () => "{priority}",
      change: (ticket, workspace, { ranks }) => {
        const from = workspace.section?.trim() || null
        if (!from && ticket.priority === "none") {
          return "in no section, and its issue has no priority"
        }
        const repository = workspace.repository ?? ""
        const sections = [
          ...sectionsOf(workspaces, workspace.repository),
          ...(made.get(repository) ?? []),
        ]
        const section = from
          ? movedSection(ticket, workspace, ranks, sections)
          : ticketSection(ticket, { ranks, sections, byRank: true })
        if (!section) {
          return undefined
        }
        made.set(repository, [...(made.get(repository) ?? []), section])
        return { name: workspace.name?.trim() ?? "", from, section }
      },
    },
  )
  return { ...plan, move: changes }
}

/**
 * The workspace name templates the repo at `root` used before the one it has
 * now: each its committed config ever set, and the default from before it set
 * one. So a changed template still knows the names the old one gave.
 */
export function earlierTemplates(root: string, template: string): string[] {
  const log = run(
    "git",
    ["log", "--format=%H", "-G", '"workspaceName"', "--", CONFIG_PATH],
    root,
  )
  const commits = log.status === 0 ? log.stdout.split("\n").filter(Boolean) : []
  const found = commits.flatMap((commit) => {
    // `./`: from `root`, wherever it is in its repository.
    const file = run("git", ["show", `${commit}:./${CONFIG_PATH}`], root)
    try {
      const value = getAt(JSON.parse(file.stdout), "tickets.workspaceName")
      return typeof value === "string" && !workspaceNameProblem(value)
        ? [value]
        : []
    } catch {
      // Deleted in that commit, or never valid: it named nothing.
      return []
    }
  })
  return [...new Set([...found, DEFAULT_WORKSPACE_NAME])].filter(
    (each) => each !== template,
  )
}

function everyWorkspace(
  args: Args,
  planAll: typeof planNames | typeof planSections,
): void {
  const input = readJson<{
    keys?: string[]
    workspaces?: Workspace[]
    repositories?: Repository[]
    tickets?: ReadTicket[]
  }>(requiredFlag(args, "input"))
  const keys = input.keys ?? []
  if (
    !Array.isArray(input.workspaces) ||
    keys.length === 0 ||
    !keys.every((key) => /^(#|[A-Za-z][A-Za-z0-9_]*)$/.test(key))
  ) {
    throw new UsageError(
      '--input takes {"keys": ["ENG"], "workspaces": [...], "repositories": [...], "tickets": [...]}, each key what comes before the number in an issue id (ENG, or # for #12)',
    )
  }
  const root = repoRoot()
  const repositories = namedRepositories(input.repositories)
  const here = repositories.find((r) => r.current)
  // Where each repository a workspace names is, worked out once each.
  const places = new Map<string, { target?: Target; naming: Naming }>()
  const naming = (configRoot: string): Naming => {
    const template =
      readRules(configRoot).workspaceName ?? DEFAULT_WORKSPACE_NAME
    return {
      template,
      ranks: ranksOf(args, configRoot),
      earlier: earlierTemplates(configRoot, template),
    }
  }
  const placeOf = ({ repository }: Workspace) => {
    const key = repository ?? ""
    let place = places.get(key)
    if (!place) {
      const listed = repositories.filter((r) => r.name === repository)
      const target: Target | undefined = !repository
        ? undefined
        : listed.length === 1
          ? targetOf(repository, listed, root)
          : {
              name: repository,
              here: false,
              configRoot: root,
              problem: "its checkout isn't one the integration lists",
            }
      // The same repository set up twice in the app is still this one.
      const again =
        target &&
        here?.remote &&
        listed[0]?.remote?.toLowerCase() === here.remote.toLowerCase()
      place =
        target && !target.here && !again
          ? { target, naming: naming(target.configRoot) }
          : { naming: naming(root) }
      places.set(key, place)
    }
    return place
  }
  // One entry per workspace, should an op have listed it twice.
  const all = [
    ...new Map(
      input.workspaces.map((w, i) => [`${w.integration} ${w.id ?? i}`, w]),
    ).values(),
  ]
  const wide = args.has("all-repositories")
  const scoped = all.filter((w) => wide || !placeOf(w).target)
  const recordedOf = (w: Workspace): string | undefined => {
    const { target } = placeOf(w)
    const cwd = target ? target.path : root
    if (!w.branch || !cwd || !fs.existsSync(cwd)) {
      return undefined
    }
    try {
      const dir = stateDir("sync", { cwd, shared: true })
      return readBranchState(dir, w.branch)?.issue
    } catch {
      // Not a git checkout: sync recorded nothing there.
      return undefined
    }
  }
  const plan = planAll(
    scoped,
    input.tickets ?? [],
    keys,
    (w) => placeOf(w).naming,
    recordedOf,
  )
  // Read once the plan has looked up every repository it names in.
  const borrowed = [...places.values()].flatMap(({ target }) =>
    wide && target?.problem
      ? [{ repository: target.name, reason: target.problem }]
      : [],
  )
  printJson({
    ...plan,
    /** Workspaces in other repositories, left out without --all-repositories. */
    elsewhere: all.length - scoped.length,
    /** Repositories named by this one's config, and why. */
    borrowed,
  })
}

function branchLine(args: Args): void {
  const file = requiredFlag(args, "description")
  const branch = requiredFlag(args, "branch")
  const description = fs.readFileSync(file, "utf8")
  const updated = addBranchLine(description, branch)
  if (updated === description) {
    console.log("UNCHANGED")
    return
  }
  // It's written back whole, so its links go back plain (see links.ts).
  fs.writeFileSync(file, plainDocumentLinks(updated))
  console.log(`ADDED ${file}`)
}

function list(args: Args): void {
  const input = readJson<{
    issues?: Assigned[]
    workspaces?: Workspace[]
    repositories?: Repository[]
    me?: Me
  }>(requiredFlag(args, "input"))
  const ranks = ranksOf(args)
  const rules = readRules(repoRoot())
  const repositories = namedRepositories(input.repositories)
  const teammatePrs =
    rules.queueTeammatePrs !== false && !args.has("no-teammate-prs")
  const others = repositories.filter((r) => !r.current && r.path)
  const workspaces = [
    ...(input.workspaces ?? []),
    ...listWorktrees(),
    ...otherWorktrees(repositories),
    ...(teammatePrs
      ? unpushedBranches(pullHeads(input.issues ?? []), [
          undefined,
          ...others.map((r) => r.path ?? undefined),
        ])
      : []),
  ]
  const me = teammatePrs ? whoAmI(input.me) : undefined
  const all = queue(input.issues ?? [], workspaces, rules.blockerMark, {
    linked: rules.queueLinked !== false && !args.has("no-linked"),
    order: rules.queueOrder,
    teammatePrs,
    me,
  })
  const priorities = args.has("priority")
    ? parsePriorities(args.get("priority") as string, ranks)
    : undefined
  const limit = args.has("limit") ? Number(args.get("limit")) : undefined
  if (limit !== undefined && !(Number.isInteger(limit) && limit > 0)) {
    throw new UsageError("--limit takes a whole number above 0")
  }
  const mapping = projectRepositories(rules.repositories ?? [])
  const shown = all
    .filter((i) => !priorities || priorities.includes(i.priority ?? "none"))
    .slice(0, limit)
  console.log(
    [
      ...shown.flatMap((issue) => [
        describeTicket(issue, ranks, rules.blockerMark) +
          (repositories.length > 0
            ? describeRepository(pickRepository(issue, repositories, mapping))
            : ""),
        ...((issue.pullRequests ?? []).length > 0
          ? (issue.pulls ?? []).map((p) => describePull(issue.id, p))
          : []),
      ]),
      `COUNT ${shown.length}`,
      `TOTAL ${all.length}`,
    ].join("\n"),
  )
}

/** A lock held longer than this is left by a run that died, and is taken over. */
export const LOCK_STALE_MS = 10 * 60 * 1000

/**
 * Takes the lock at `dir` (a directory, made atomically), waiting up to
 * `waitMs` for whoever holds it. Returns the token that releases it, or
 * undefined when it's still held when the wait runs out.
 */
export function takeLock(
  dir: string,
  waitMs: number,
  options: { staleMs?: number; pollMs?: number; now?: () => number } = {},
): string | undefined {
  const { staleMs = LOCK_STALE_MS, pollMs = 250, now = Date.now } = options
  const until = now() + waitMs
  const token = randomUUID()
  fs.mkdirSync(path.dirname(dir), { recursive: true })
  for (;;) {
    try {
      fs.mkdirSync(dir)
      fs.writeFileSync(path.join(dir, "token"), token)
      return token
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw error
      }
    }
    const since = fs.statSync(dir, { throwIfNoEntry: false })?.mtimeMs
    if (since !== undefined && now() - since > staleMs) {
      fs.rmSync(dir, { recursive: true, force: true })
      continue
    }
    if (now() >= until) {
      return undefined
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pollMs)
  }
}

/** Releases the lock at `dir` when `token` holds it. True when it did. */
export function releaseLock(dir: string, token: string): boolean {
  const held = fs.readFileSync(path.join(dir, "token"), "utf8")
  if (held.trim() !== token) {
    return false
  }
  fs.rmSync(dir, { recursive: true, force: true })
  return true
}

/** The lock opening workspaces takes, shared by every worktree of the repo. */
function openLock(): string {
  return path.join(stateDir("start-work", { shared: true }), "open.lock")
}

function lock(args: Args): void {
  const wait = Number(args.get("wait") ?? 300)
  if (!(Number.isFinite(wait) && wait >= 0)) {
    throw new UsageError("--wait takes a number of seconds")
  }
  const token = takeLock(openLock(), wait * 1000)
  if (!token) {
    console.log(`BUSY after ${wait}s`)
    process.exitCode = 1
    return
  }
  console.log(`LOCKED ${token}`)
}

function unlock(args: Args): void {
  const token = requiredFlag(args, "token")
  let released = false
  try {
    released = releaseLock(openLock(), token)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error
    }
  }
  console.log(released ? "UNLOCKED" : "NOT-HELD")
}

const USAGE = `Usage: work.ts <command>

  plan --input <file> [--section <name> | --section-by-rank | --no-section]
       [--workspaces-repository <name>] [--ranks <names>] [--prompts <dir>]
       [--pr <n> [--pr-branch <stack|push>]] [--title "<title>" [--notes <file>]]
                  Decide each ticket in <file> ({"tickets": [...], "workspaces":
                  [...]}) against the open workspaces and this repo's git
                  worktrees. Writes nothing to any tracker. Prints one line each:
                    START <ID> "<title>" name="<name>" branch=<branch> exact=<yes|no>
                          section=<"name"|none> state=<move|keep> prompt=<file>
                    EXISTS <ID> workspace="<name>" branch=<branch>
                          branch-line=<add|keep> state=<move|keep>
                    SKIP <ID> <not found|done|canceled|pr-merged #n|
                          pr-closed #n|pr-fork #n>
                    PR <ID> #<n> state=<...> work-off=<...> ... (as for list)
                  and writes each START's agent prompt to <file>. A PR line
                  follows a START for each pull request of a ticket's
                  "pulls" (each as the source-control prAuthors op reads
                  it) when they're all teammates' (as for list, by the
                  top-level "me"), to offer working off one. With --pr
                  <n>, the one ticket in <file> works off its pull request
                  #<n> (one of its "pulls"), and its START line adds
                    pr=<n> pr-branch=<stack|push> pr-head=<branch>
                  pr-branch is --pr-branch, else the config's
                  tickets.teammatePrBranch, else stack: a branch of the
                  person's own made from <branch> (the workspace's base),
                  or push: <branch> itself (exact=yes). The prompt says
                  whose pull request it is and to read its description,
                  reviews, and CI first. A merged, closed, or fork's pull
                  request is SKIP pr-merged, pr-closed, or pr-fork. <name> is
                  the config's tickets.workspaceName filled in (default
                  "{id}: {title}"; also {priority}, {category} (a
                  ticket's "category" in <file>), {id:short} (the id's
                  number), {due} (a ticket's "dueDate"; {due:MM/DD} in
                  a format of YYYY, YY, MMM, MM, M, DD, and D), and
                  {title:N} and {category:N} (cut to N
                  characters, at a word when one ends in reach)). Without a
                  section flag, a workspace goes in the section named for
                  its ticket's priority (tickets.ranks), or in none when it
                  has no priority and the config doesn't name that rank;
                  --section-by-rank files those under "No priority" too.
                  A section a workspace in <file> is in is used when it's for
                  the same thing, whatever its case, punctuation, or emoji
                  ("p0", "🔥 P0"), and for a priority also under the
                  tracker's name for it or with "priority" ("High priority",
                  "P0 - High").
                  With --workspaces-repository, the workspaces open in another
                  repository, the one of "repositories" in <file> (the
                  workspaces integration's, as for list) <name> gives: names
                  and ranks come from the config in its checkout, its git
                  worktrees count too. A first line says so:
                    REPOSITORY "<name>" path=<"path"|none> config=<own|this>
                          base=<branch|default> [here] [reason="<why>"]
                  config=this when this repo's config stands in for it, and
                  why (no checkout, no config there, an invalid one);
                  base is its config's repo.baseBranch, or default for its
                  default branch; here when it's this repository after all,
                  planned as without the flag.
                  With --title, plans one new workspace for work with no
                  ticket (<file> gives only "workspaces"), named <title> on
                  a branch from it, its agent's prompt the title and the
                  notes in --notes, and without a section flag in the section
                  of the workspace this session runs in, or none (none with
                  --workspaces-repository):
                    START "<title>" name="<title>" branch=<branch> exact=no
                          section=<"name"|none> state=keep prompt=<file>
                  or EXISTS "<title>" workspace="<name>" branch=<branch>
                  when a workspace is already on that branch.
  reuse (--input <file> | --title "<title>")
        [--section <name> | --section-by-rank | --no-section] [--ranks <names>]
        [--yes [--rename <command>]]
                  Work in this workspace instead of a new one: on the one
                  ticket in <file> (as for plan), or with no ticket on work
                  named <title>. Prints
                    REUSE [<ID> "<title>"|"<title>"] branch=<now> -> <new>
                          name="<name>" section=<"name"|none|keep>
                          [branch-line=<add|keep> state=<move|keep>]
                  or EXISTS (another workspace has the ticket) or SKIP, as
                  for plan. With --yes, it then renames this worktree's
                  branch and prints RENAMED branch=<new>, KEPT branch=<b>
                  when it already fits, or FAILED (exit 1) when the branch
                  is pushed or the new name is taken. --rename renames with
                  <command> (a stacking integration's rename op, its <name>
                  left in) instead of git branch -m.
  name --input <file> [--ranks <names>]
                  The name for the workspace in <file> ({"ticket": {...},
                  "workspace": {"name", "section"}, "sections": [the ones
                  in use in this repository]}, the ticket as for plan) now, as sync keeps it in step with its issue:
                    RENAME name="<new>" from="<old>" section=<"name"|keep>
                  when its name follows the config's tickets.workspaceName
                  and the issue's title, priority, category, or due date
                  changed it (section="<rank>" when it sits in another
                  priority's section and the config's
                  sync.moveWorkspaceSection is true),
                    KEEP name="<name>"
                  when it already fits, or
                    LEAVE name="<name>" reason="<why>"
                  when someone named it by hand (or the template has no
                  {id} to tell).
  names --input <file> [--all-repositories] [--ranks <names>]
                  The same, names only, for every workspace in <file> ({"keys": ["ENG"],
                  "workspaces": [...], "repositories": [...], "tickets":
                  [...]}; a key is what comes before the number in an issue
                  id, "#" for #12). Finds each one's issue: the one sync
                  recorded for its branch, else the one its branch names, its
                  app links ("issue"), or its name gives. Prints JSON: "read"
                  (issues to add to "tickets", as for plan, or as {"id",
                  "missing": true} or {"id", "error": "<why>"}, before running
                  it again), "rename" ("from" and "name", and "closed" when its
                  issue is done or canceled; never a section), "keep" (how many already fit), "skip" (with
                  each "reason"), "elsewhere" (how many are in other
                  repositories, left out without --all-repositories), and
                  "borrowed" (repositories named by this one's config, and
                  why). Each repository's names follow the config in its own
                  checkout, and a name an earlier tickets.workspaceName gave
                  (from the config's git history, or the default) counts as
                  the template's, not as given by hand.
  sections --input <file> [--all-repositories] [--ranks <names>]
                  Which priority section every workspace in the same <file>
                  belongs in. Prints the same JSON, with "move" (the
                  workspace's "name", which stays, its section now "from",
                  null for none, and its new "section") in place of "rename".
                  A workspace in another priority's section (tickets.ranks)
                  moves, and one in no section ("section": null) goes in its
                  issue's priority's, as plan files a new one, or is skipped
                  when its issue has no priority. One named by hand moves
                  too. One in any other section is skipped, and so is one
                  whose "section" is left out, since it isn't known.
  branch-line --description <file> --branch <branch>
                  Add a "> Branch:" line on top of the description in <file>,
                  in place. Prints ADDED <file>, or UNCHANGED when it has one.
  list --input <file> [--priority <names>] [--limit <n>] [--ranks <names>]
       [--no-linked] [--no-teammate-prs]
                  The tickets in <file> ({"issues": [...], "workspaces": [...],
                  "repositories": [...]}) with no work started yet, in the order to pick them up
                  (by the config's tickets.queueOrder, default its
                  tickets.blockerMark in the title, then priority, then most
                  recently filed). A ticket
                  marked "link": true (from a read-only tracker) is left out
                  with --no-linked or the config's tickets.queueLinked false:
                    TICKET <ID> "<rank>" due=<date|none>
                           filed=<date|unknown> [by="<name>"] [<state>]
                           [blocker] [blocks-other-work] "<title>" <url>
                           [repo="<name>" from=<why> [here] | repo=?
                            [candidates="<names>"]]
                  each followed, for a ticket with pull requests, by one
                  line per pull request in its "pulls":
                    PR <ID> #<n> state=<draft|open|approved|
                           changes-requested|closed|merged>
                           work-off=<yes|merged|closed|fork>
                           author="<login>" updated=<date|unknown>
                           head=<branch> "<title>" <url>
                  then COUNT <n> (printed) and TOTAL <n> (before --priority
                  and --limit). A ticket with pull requests is listed only
                  when they're all teammates': "pulls" holds one per
                  "pullRequests" entry, and none was opened by or has a
                  commit from the top-level "me" ({"login", "emails"}, the
                  source-control currentUser op's, plus git config
                  user.email) or has a workspace on its head branch, a git
                  worktree on it, or a local branch of that name with
                  commits no remote has (unpushed work of the person's), in
                  this repository or another of "repositories" with a
                  checkout here. Not with --no-teammate-prs or the
                  config's tickets.queueTeammatePrs false. The git
                  worktrees of those other repositories count as
                  workspaces for every ticket. With "repositories" (the workspaces
                  integration's, each {"name", "remote", "path", "current"}),
                  each line ends with the one its work lands in: the one
                  repository it names (from=named), else the one the
                  config's tickets.repositories maps its "project" to
                  (from=project), else the one checkout holding the paths
                  it names (from=code), or the only one (from=only); "here"
                  when that's this one. repo=? when it's unclear, with the
                  repositories it names, if any.
  lock [--wait <seconds>]
                  Take the repo's lock on opening workspaces, shared by all
                  its worktrees, so starts running side by side open one at a
                  time. Waits up to <seconds> (default 300) for whoever holds
                  it, then prints LOCKED <token>, or BUSY (exit 1) when it's
                  still held. A lock older than ${LOCK_STALE_MS / 60000} minutes was left by a run that
                  died, and is taken over.
  unlock --token <token>
                  Release the lock <token> took. Prints UNLOCKED, or NOT-HELD
                  when that token no longer holds it.

--ranks names the priorities ${PRIORITIES.join(", ")}, in that order, for
sections, TICKET lines, and --priority (default: the config's tickets.ranks,
with plan --workspaces-repository that repository's, else ${DEFAULT_RANKS.join(", ")}). Exits ${USAGE_EXIT} on bad arguments or input.`

const SUBCOMMANDS: Record<string, (args: Args) => void> = {
  plan,
  reuse,
  name,
  names: (args) => everyWorkspace(args, planNames),
  sections: (args) => everyWorkspace(args, planSections),
  "branch-line": branchLine,
  list,
  lock,
  unlock,
}

export function main(argv: string[]): void {
  runSubcommand(argv, USAGE, SUBCOMMANDS, (rest) => parseFlags(rest, SWITCHES))
}

if (isMain(import.meta.filename)) {
  runMain(() => main(process.argv.slice(2)))
}
