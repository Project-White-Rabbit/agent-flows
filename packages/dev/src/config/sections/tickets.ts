import type {
  DetectContext,
  Detection,
  FieldPattern,
  FieldValue,
  SectionSpec,
} from "../types.ts"
import { timeZoneProblem } from "./sync.ts"

/** The priorities on the issue tracker's scale, most urgent first. */
export const ISSUE_PRIORITIES = [
  "urgent",
  "high",
  "medium",
  "low",
  "none",
] as const

/** What each priority is called, in ISSUE_PRIORITIES order, unless `ranks` says. */
export const DEFAULT_RANKS = ["Urgent", "High", "Medium", "Low", "No priority"]

/**
 * What's wrong with a list of rank names, or undefined: one per priority, no
 * two alike, and a priority's own name (`high`) only in its own place, so a
 * name always reads back as the same priority.
 */
export function ranksProblem(ranks: string[]): string | undefined {
  if (ranks.length !== ISSUE_PRIORITIES.length) {
    return `must name ${ISSUE_PRIORITIES.length} ranks, one each for ${ISSUE_PRIORITIES.join(", ")} (got ${ranks.length})`
  }
  const lower = ranks.map((r) => r.trim().toLowerCase())
  const twice = lower.find((r, i) => lower.indexOf(r) !== i)
  if (twice !== undefined) {
    return `names \`${twice}\` twice`
  }
  const misplaced = lower.findIndex(
    (r, i) =>
      ISSUE_PRIORITIES.includes(r as never) && ISSUE_PRIORITIES[i] !== r,
  )
  return misplaced >= 0
    ? `names the \`${ISSUE_PRIORITIES[misplaced]}\` rank \`${ranks[misplaced]}\`, another priority's name`
    : undefined
}

/**
 * The placeholders a `workspaceName` template fills in, and the forms each
 * takes after a colon: `short` (the id's number), a length to cut to (`N`),
 * or a date format (`FORMAT`).
 */
export const WORKSPACE_NAME_PLACEHOLDERS = {
  id: ["short"],
  title: ["N"],
  priority: [],
  category: ["N"],
  due: ["FORMAT"],
} as const satisfies Record<string, readonly ("short" | "N" | "FORMAT")[]>

/** The parts of a `{due:FORMAT}` date format, longest first so `MMM` wins over `MM`. */
export const DATE_TOKENS = ["YYYY", "YY", "MMM", "MM", "M", "DD", "D"] as const

const DATE_TOKEN = DATE_TOKENS.join("|")

/** A date format: tokens, with spaces, `/`, `.`, `,`, or `-` between them. */
const DATE_FORMAT = `(?:${DATE_TOKEN})(?:[ /.,-]*(?:${DATE_TOKEN}))*`

/** A placeholder in a `workspaceName` template: its name, then its form. */
export const WORKSPACE_NAME_PLACEHOLDER = new RegExp(
  `\\{(id|title|priority|category|due)(?::(short|[1-9]\\d*|${DATE_FORMAT}))?\\}`,
  "g",
)

/** The placeholders as a list for messages: `{id}`, `{id:short}`, … */
function placeholderList(): string {
  return Object.entries(WORKSPACE_NAME_PLACEHOLDERS)
    .flatMap(([name, forms]) => [
      `\`{${name}}\``,
      ...forms.map((f) => `\`{${name}:${f}}\``),
    ])
    .join(", ")
}

/** How start-work names a workspace when `tickets.workspaceName` doesn't say. */
export const DEFAULT_WORKSPACE_NAME = "{id}: {title}"

/**
 * What's wrong with a workspace name template, or undefined: it names the
 * issue with `{id}` or `{title}` and uses only the known placeholders.
 */
export function workspaceNameProblem(template: string): string | undefined {
  const used = [...template.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1])
  const known = (text: string) => {
    const [name, form] = text.split(":", 2) as [string, string | undefined]
    const forms: readonly string[] | undefined =
      WORKSPACE_NAME_PLACEHOLDERS[
        name as keyof typeof WORKSPACE_NAME_PLACEHOLDERS
      ]
    if (!forms) {
      return false
    }
    return (
      form === undefined ||
      (form === "short" && forms.includes("short")) ||
      (/^[1-9]\d*$/.test(form) && forms.includes("N")) ||
      (new RegExp(`^${DATE_FORMAT}$`).test(form) && forms.includes("FORMAT"))
    )
  }
  const unknown = used.find((text) => !known(text))
  if (unknown !== undefined) {
    return `has an unknown placeholder \`{${unknown}}\` (use ${placeholderList()}, where N is a length and FORMAT a date format of ${DATE_TOKENS.map((t) => `\`${t}\``).join(", ")}, such as \`MM/DD\` or \`MMM D\`)`
  }
  const names = used.map((text) => text.split(":")[0])
  return !names.includes("id") && !names.includes("title")
    ? "must name the issue with `{id}` or `{title}`"
    : undefined
}

/** A tracker's name for a priority (`High (2)`, `Highest`, `No priority`), on its scale. */
function trackerPriority(
  text: string,
): (typeof ISSUE_PRIORITIES)[number] | undefined {
  const t = text.toLowerCase()
  if (/\b(no priority|none|lowest)\b/.test(t)) {
    return "none"
  }
  if (/\b(urgent|highest)\b/.test(t)) {
    return "urgent"
  }
  return (["high", "medium", "low"] as const).find((p) =>
    new RegExp(`\\b${p}\\b`).test(t),
  )
}

/** A markdown table's rows, each as its cells, header first. */
function tables(text: string): string[][][] {
  const found: string[][][] = []
  let rows: string[][] = []
  for (const line of [...text.split("\n"), ""]) {
    const row = line.trim()
    if (row.startsWith("|")) {
      if (!/^\|[\s|:-]+\|$/.test(row)) {
        rows.push(
          row
            .replace(/^\||\|$/g, "")
            .split("|")
            .map((c) => c.trim().replaceAll(/\*\*|`/g, "")),
        )
      }
      continue
    }
    if (rows.length > 1) {
      found.push(rows)
    }
    rows = []
  }
  return found
}

/**
 * The repo's rank names, from a prioritization doc's table: one row per rank,
 * its name in the first column and the tracker priority it maps to in another
 * (`| P0 | … | High (2) |`), every priority once. Undefined when no table does.
 */
export function ranksFromDoc(text: string): string[] | undefined {
  for (const [, ...body] of tables(text)) {
    const width = Math.min(...body.map((r) => r.length))
    for (let column = 1; column < width; column++) {
      const ranks: string[] = []
      for (const row of body) {
        const priority = trackerPriority(row[column])
        const index = priority ? ISSUE_PRIORITIES.indexOf(priority) : -1
        if (index < 0 || ranks[index] !== undefined || !row[0]) {
          break
        }
        ranks[index] = row[0]
      }
      if (
        body.length === ISSUE_PRIORITIES.length &&
        ranks.filter(Boolean).length === ISSUE_PRIORITIES.length &&
        !ranksProblem(ranks)
      ) {
        return ranks
      }
    }
  }
  return undefined
}

/**
 * `tickets.repositories` as a lookup: each tracker project, lowercased, to
 * the repository its work lands in. An entry is `<project>=<repository>`.
 */
export function projectRepositories(entries: string[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const entry of entries) {
    const at = entry.lastIndexOf("=")
    const project = entry.slice(0, at).trim().toLowerCase()
    const repository = entry.slice(at + 1).trim()
    if (at > 0 && project && repository) {
      map.set(project, repository)
    }
  }
  return map
}

/** What's wrong with `tickets.repositories`, or undefined: no project twice. */
export function repositoriesProblem(entries: string[]): string | undefined {
  const projects = entries.map((e) =>
    e.slice(0, e.lastIndexOf("=")).trim().toLowerCase(),
  )
  const twice = projects.find((p, i) => projects.indexOf(p) !== i)
  return twice === undefined ? undefined : `maps the project \`${twice}\` twice`
}

/**
 * What start-ticket-queue can order the queue by, each naming its own way
 * round, and what it sorts on: two keys on the same thing (`newest` and
 * `oldest`) can't both be in one order.
 */
export const QUEUE_ORDER_KEYS = {
  blocker: "blocker mark",
  blocks: "blocking other work",
  "most-urgent": "priority",
  "least-urgent": "priority",
  "earliest-due": "due date",
  "latest-due": "due date",
  newest: "filing date",
  oldest: "filing date",
} as const
export type QueueOrderKey = keyof typeof QUEUE_ORDER_KEYS

/**
 * The queue's order when `tickets.queueOrder` doesn't say: the marked
 * blockers first (they stop a customer), then most urgent first, then the
 * most recently filed.
 */
export const DEFAULT_QUEUE_ORDER: QueueOrderKey[] = [
  "blocker",
  "most-urgent",
  "newest",
]

const QUEUE_ORDER_LIST = Object.keys(QUEUE_ORDER_KEYS)
  .map((k) => `\`${k}\``)
  .join(", ")

/** What's wrong with `tickets.queueOrder`, or undefined: known keys, one per thing sorted on. */
export function queueOrderProblem(keys: string[]): string | undefined {
  if (keys.length === 0) {
    return "must name at least one key"
  }
  const unknown = keys.find((k) => !Object.hasOwn(QUEUE_ORDER_KEYS, k))
  if (unknown !== undefined) {
    return `has an unknown key \`${unknown}\` (use ${QUEUE_ORDER_LIST})`
  }
  const on = keys.map((k) => QUEUE_ORDER_KEYS[k as QueueOrderKey])
  const again = on.findIndex((what, i) => on.indexOf(what) !== i)
  if (again < 0) {
    return undefined
  }
  const before = keys[on.indexOf(on[again])]
  return before === keys[again]
    ? `names \`${before}\` twice`
    : `names \`${before}\` and \`${keys[again]}\`, which both sort by ${on[again]} (keep one)`
}

/** A tracked doc about how the team prioritizes (`TASK_PRIORITIZATION.md`). */
const PRIORITIZATION_DOC = /(^|\/)[^/]*priorit[^/]*\.mdx?$/i

function detectTickets(ctx: DetectContext): Detection | undefined {
  for (const file of ctx.tracked.filter((f) => PRIORITIZATION_DOC.test(f))) {
    const ranks = ranksFromDoc(ctx.read(file) ?? "")
    if (
      ranks?.some((r, i) => r.toLowerCase() !== DEFAULT_RANKS[i].toLowerCase())
    ) {
      return {
        values: { ranks },
        evidence: [
          `${file} ranks work as ${ranks.join(", ")}, mapped to the tracker's ${ISSUE_PRIORITIES.join(", ")}`,
        ],
      }
    }
  }
  return undefined
}

const PRIORITY: FieldPattern = {
  regex: /^(urgent|high|medium|low|none)$/,
  hint: "`urgent`, `high`, `medium`, `low`, or `none`",
}

const MARK: FieldPattern = {
  regex: /^\S{1,4}$/,
  hint: "a short mark with no spaces, such as an emoji (`🛑`)",
}

export const tickets: SectionSpec = {
  path: "tickets",
  name: "Ticket rules",
  purpose:
    "How the team files and ranks issues, beyond what any one tracker holds: the planning document, the blocker mark, and the rules create-tickets checks before filing",
  fields: [
    {
      key: "planningDoc",
      type: "boolean",
      description:
        "Record each create-tickets run's notes, and the issues filed from them, in the planning document of the cycle they're filed in, and link each issue back to it with a `> Planning:` line",
      example: true,
    },
    {
      key: "blockerMark",
      description:
        "Mark at the start of the title of an issue that stops a customer: create-tickets adds it to an item marked `blocker`, sync keeps it when it retitles, and start-ticket-queue takes marked issues first, ahead of every priority (as `queueOrder` places `blocker`)",
      example: "🛑",
      pattern: MARK,
    },
    {
      key: "dueDateRequired",
      type: "string[]",
      description:
        "Priorities (`urgent`, `high`, `medium`, `low`, `none`, on the tracker's scale) whose issues must have a due date: create-tickets won't file one without it, unless the issue is a parent whose sub-issues carry the dates, and sync asks for one when it files or ranks the branch's issue at one of them",
      example: ["high"],
      pattern: PRIORITY,
    },
    {
      key: "ranks",
      type: "string[]",
      description:
        "The team's names for the tracker's priorities, one each for `urgent`, `high`, `medium`, `low`, and `none`, in that order (default `Urgent`, `High`, `Medium`, `Low`, `No priority`): start-work files each new workspace in the sidebar section named after its issue's (unless given `--section` or `--no-section`), start-ticket-queue shows them and takes them in `--priority`, and create-tickets takes them as an item's priority and shows them beside it",
      example: ["Urgent", "P0", "P1", "P2", "Audit"],
      check: (value: FieldValue) => ranksProblem(value as string[]),
    },
    {
      key: "priorityGuidance",
      description:
        "The team's own rules for ranking new work, in words, or the repo-relative file that holds them (`docs/priorities.md`): create-tickets (and start-work, which files through it) ranks each new item the notes don't rank by them, ahead of its built-in rules (clearly minor work low, else the priority of the issue it comes out of, else the default), which still rank whatever the guidance says nothing about. A rank the notes or the person give always wins, and an issue that already exists keeps its own",
      example:
        "P0 is anything customer-facing that's broken. Audits are always the lowest rank. Follow-ups from a P0 stay P0 unless they're cleanup",
    },
    {
      key: "workspaceName",
      description:
        "How start-work names the workspace it opens on an issue (and the one `--reuse` renames), with `{id}` for the issue's id (`{id:short}` its number alone), `{title}` for its title (`{title:40}` cut at a word to at most 40 characters; `{category:N}` likewise), `{priority}` for its priority by the team's name for it (`ranks`), `{category}` for its label by the kind of work (from the tracker's `values.labels`), and `{due}` for its due date (`2026-11-30`; `{due:MM/DD}` in a format of `YYYY`, `YY`, `MMM`, `MM`, `M`, `DD`, and `D`, such as `{due:MMM D}` for `Nov 30`); default `{id}: {title}`. A priority, category, or due date the issue doesn't have drops out with the separator beside it and any word or symbol glued to it (`@{due}`, `due {due}`), and a bracketed part left with nothing filled in goes whole, its words included (`{title} (due {due:MMM D})` reads `Fix it` with no due date). Sync keeps the name in step when the issue's title, priority, or due date changes, unless someone renamed the workspace by hand (with no `{id}` in the template it can't tell, and leaves it). Work with no issue is still named after its title. A workspace opened in another repository is named by that repository's config",
      example: "{priority}/{category}: {title}",
      check: (value: FieldValue) => workspaceNameProblem(value as string),
    },
    {
      key: "estimateScale",
      type: "number[]",
      description:
        "The estimates the team sizes work in, smallest first: sync and create-tickets estimate on it, and create-tickets refuses an estimate off it",
      example: [1, 2, 4, 8],
    },
    {
      key: "parentFollowsSubIssues",
      type: "boolean",
      description:
        "A parent issue takes the priority of its most urgent open sub-issue, and, when it has no cycle, the cycle of its earliest one",
      example: true,
    },
    {
      key: "subIssues",
      description:
        "What create-tickets (and start-work, which files through it) does with an item that matching finds is part of a larger open issue: `auto` files it as a sub-issue of that issue (the default), `ask` asks at the confirmation, and `never` files it on its own. A parent the notes name is kept either way, and sync, which runs unattended, files under a larger issue unless this is `never`",
      example: "never",
      pattern: {
        regex: /^(auto|ask|never)$/,
        hint: "`auto`, `ask`, or `never`",
      },
    },
    {
      key: "linkedWork",
      description:
        "What create-tickets (and start-work, which files through it) does with an item whose work an issue in a tracker at `link` (read-only, such as a customer's workspace) already describes: `drop` drops the item and names that issue as already tracked (the default), `file` still files it in the tracker at `track`, linking the read-only issue from its description, so the team's own tracker has the work too",
      example: "file",
      pattern: {
        regex: /^(drop|file)$/,
        hint: "`drop` or `file`",
      },
    },
    {
      key: "queueLinked",
      type: "boolean",
      description:
        "start-ticket-queue lists the issues assigned to you in trackers at `link` (read-only) too (default true); false leaves them out, for a team whose work in a read-only tracker is always filed in its own as well",
      example: false,
    },
    {
      key: "queueTeammatePrs",
      type: "boolean",
      description:
        "start-ticket-queue also lists an issue assigned to you whose pull requests were all opened and worked on by other people (none with a commit of yours, and no workspace of yours on one), and offers to work off a teammate's open one (default true); false leaves every issue with a pull request out, as for a team that never picks up a teammate's pull request from the queue",
      example: false,
    },
    {
      key: "teammatePrBranch",
      description:
        "Where work off a teammate's pull request goes, in start-ticket-queue and start-work's `--pr`: `stack` (the default) on a new branch of your own made from theirs, with its own pull request onto their branch, so theirs only changes when they take your work; `push` on their branch itself, so what you push lands in their pull request. Either can be picked for one issue when it starts",
      example: "push",
      pattern: {
        regex: /^(stack|push)$/,
        hint: "`stack` or `push`",
      },
    },
    {
      key: "queueOrder",
      type: "string[]",
      description:
        "The order start-ticket-queue goes through issues in, as sort keys applied in turn, each breaking the ties of the ones before it: `blocker` (the issues whose title has `blockerMark` first), `blocks` (the ones blocking other work first), `most-urgent` or `least-urgent`, `earliest-due` or `latest-due`, and `newest` or `oldest` (by when it was filed), at most one of each pair. Default `blocker`, `most-urgent`, `newest`; an issue with no due date, or no known filing date, comes last within its group either way round",
      example: ["most-urgent", "latest-due", "blocker", "blocks"],
      pattern: {
        regex:
          /^(blocker|blocks|most-urgent|least-urgent|earliest-due|latest-due|newest|oldest)$/,
        hint: "`blocker`, `blocks`, `most-urgent`, `least-urgent`, `earliest-due`, `latest-due`, `newest`, or `oldest`",
      },
      check: (value: FieldValue) => queueOrderProblem(value as string[]),
    },
    {
      key: "repositories",
      type: "string[]",
      description:
        "Which repository each tracker project's work lands in, as `<project>=<repository>` (the repository by the name the workspaces integration's `repositories` op gives it): start-ticket-queue opens an issue in that project in that repository, unless the issue names another. A project not listed is decided from the issue itself",
      example: ["Scenarios=noah-server", "Assistant=ai-assistant"],
      pattern: {
        regex: /^[^=]*\S[^=]*=[^=]*\S[^=]*$/,
        hint: "`<project>=<repository>`, such as `Scenarios=noah-server`",
      },
      check: (value: FieldValue) => repositoriesProblem(value as string[]),
    },
    {
      key: "assignOnSync",
      type: "boolean",
      description:
        "Sync assigns the branch's issue to the person running it on every remote pass, not only when it files the issue (default false: sync never reassigns)",
      example: true,
    },
    {
      key: "timezone",
      description:
        "IANA time zone the team plans in, for what \"today\" is when create-tickets checks due dates and dates planning sections (default: this machine's). Set it only for a team that works in one zone, never from your own machine's",
      example: "America/Los_Angeles",
      check: timeZoneProblem,
    },
  ],
  lookup:
    "Leave it out unless the repo's agent instructions say how the team ranks and files work: a planning document per cycle, a mark for customer blockers, due dates required at some priorities, its own names for the priorities (P0, P1, …, read off the doc that maps them to the tracker's), its own rules for ranking new work (`priorityGuidance`: set it when the person gives some or a doc in the repo holds them, naming the doc rather than copying it; never required, so mention it at most once and move on without it), parents ranked by their sub-issues, whether work goes under a larger issue, the order to take up the issues in (most urgent first, then the earliest due, …), the estimates the team sizes work in, which repository a tracker project's work lands in when it isn't this one",
  detect: detectTickets,
}
