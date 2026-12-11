// Writes a front-end plugin's skills from the installed base: one wrapper per
// flow, sending `/<plugin>:<flow>` (or the host's form of it) to the flow's
// file in dev-flows-base. The build renders each wrapper once per host as a
// template (flows/<host>/front-end), with slots for the front end's plugin
// and marketplace, so this command needs nothing but Node: a front end in
// another repo runs it from the base the session already has, and
// FRONT-END.md walks an agent through the rest.
//
// A front end can keep its own version of a flow (`--exclude`); this never
// overwrites a skill it didn't write, and only removes wrappers it wrote.

import fs from "node:fs"
import path from "node:path"
import {
  isMain,
  parseFlags,
  printJson,
  requiredFlag,
  runSubcommand,
  UsageError,
} from "./lib.ts"

/** The hosts a front end can be a plugin for. */
export const FRONT_END_HOSTS = ["claude", "cursor", "codex", "amp"] as const

export type FrontEndHost = (typeof FRONT_END_HOSTS)[number]

/** Where the base keeps a host's wrapper templates, relative to its root. */
export function templatesDir(host: FrontEndHost): string {
  return `flows/${host}/front-end`
}
/** Stands for the front end's plugin name in a template. */
export const PLUGIN_SLOT = "__FRONT_END_PLUGIN__"
/** Stands for the front end's marketplace in a template. */
export const MARKETPLACE_SLOT = "__FRONT_END_MARKETPLACE__"
/**
 * Stands for what a wrapper adds for its front end in a template: the flows
 * the front end answers itself, and the flags it renames. Empty for most.
 */
export const NOTES_SLOT = "__FRONT_END_NOTES__"

/** How each host writes a front end's command, `<caller>` for its name. */
export const COMMAND_PREFIXES: Record<FrontEndHost, string> = {
  claude: "/<caller>:",
  cursor: "/<caller>-",
  codex: "$<caller>:",
  amp: "<caller>:",
}

/** Another command name a front end answers a flow under, beside the flow's own. */
export type CommandName = { name: string; flow: string }

/** `<name>=<flow>`, as `--name` takes it. */
export function parseName(text: string): CommandName {
  const match = /^([a-z0-9][a-z0-9-]*)=([a-z0-9][a-z0-9-]*)$/.exec(text.trim())
  if (!match) {
    throw new UsageError(
      `--name takes <command>=<flow>, comma-separated: ${text}`,
    )
  }
  return { name: match[1] as string, flow: match[2] as string }
}

/**
 * `template` (a flow's wrapper, its slots unfilled) as the wrapper of `name`,
 * another command for the same flow: the command it's invoked as changes, and
 * nothing else does, so it reads the same flow file.
 */
export function renameWrapper(
  template: string,
  host: FrontEndHost,
  flow: string,
  name: string,
): string {
  const cmd = COMMAND_PREFIXES[host].replace("<caller>", PLUGIN_SLOT)
  const escaped = cmd.replace(/[$/.*+?^{}()|[\]\\]/g, "\\$&")
  const skill = host === "cursor" ? `${PLUGIN_SLOT}-` : ""
  return template
    .replace(
      new RegExp(`^name: ${skill}${flow}$`, "m"),
      () => `name: ${skill}${name}`,
    )
    .replace(
      new RegExp(`${escaped}${flow}(?![a-z0-9-])`, "g"),
      () => `${cmd}${name}`,
    )
}

/** What a wrapper written under another command's name adds: it is that command. */
export function renamedNote(
  host: FrontEndHost,
  plugin: string,
  flow: string,
  name: string,
): string {
  const cmd = COMMAND_PREFIXES[host].replace("<caller>", plugin)
  return `\n\n   \`${cmd}${name}\` is this plugin's other name for \`${cmd}${flow}\`: wherever the flow names \`${cmd}${flow}\`, it means this command.`
}

/** A flag a front end takes under its own name, passed on as the flow's. */
export type FlagAlias = { flow: string; from: string; to: string }

const FLAG = /^--[a-z0-9][a-z0-9-]*$/

/** `<flow>:--<from>=--<to>`, as `--alias` takes it. */
export function parseAlias(text: string): FlagAlias {
  const match = /^([a-z0-9-]+):(--[^=]+)=(--.+)$/.exec(text.trim())
  if (
    !match ||
    !FLAG.test(match[2] as string) ||
    !FLAG.test(match[3] as string)
  ) {
    throw new UsageError(
      `--alias takes <flow>:--<flag>=--<flow's flag>, comma-separated: ${text}`,
    )
  }
  return {
    flow: match[1] as string,
    from: match[2] as string,
    to: match[3] as string,
  }
}

/**
 * What `flow`'s wrapper adds for its front end, after its last step: the
 * flows the front end answers itself (`own`), which every flow it runs must
 * go to rather than to the base's file, and the flags it renames for this
 * flow. Empty when there are neither, so most wrappers are the template.
 */
export function wrapperNotes(
  host: FrontEndHost,
  plugin: string,
  flow: string,
  own: readonly string[],
  aliases: readonly FlagAlias[],
): string {
  const cmd = COMMAND_PREFIXES[host].replace("<caller>", plugin)
  const notes: string[] = []
  const answered = [...own].sort()
  if (answered.length > 0) {
    const list = answered.map((id) => `\`${cmd}${id}\``).join(", ")
    notes.push(
      `This plugin answers ${list} itself, with its own version of ${answered.length === 1 ? "that flow" : "those flows"}. Whenever the flow you follow (or one it runs) says to run the ${answered.join(", ")} flow by reading its file, run this plugin's own command instead, with the arguments the flow gives, and carry on from what it reports.`,
    )
  }
  const renamed = aliases.filter((alias) => alias.flow === flow)
  if (renamed.length > 0) {
    const pairs = renamed.map((alias) => `\`${alias.from}\` as \`${alias.to}\``)
    notes.push(
      `Before following the flow, write ${pairs.join(", ")} in the arguments: ${renamed.length === 1 ? "it's this plugin's name for that flag" : "they're this plugin's names for those flags"}.`,
    )
  }
  return notes.map((note) => `\n\n   ${note}`).join("")
}
/** Every wrapper's notice starts with this; nothing else is ever replaced. */
export const WRAPPER_MARK = "<!-- Generated: sends "

const NAME = /^[a-z0-9][a-z0-9-]*$/

const USAGE = `Usage: front-end.ts <write|check> --plugin <name> --marketplace <name> --dir <plugin dir> [--host <claude|cursor|codex|amp>] [--exclude <flow,flow>] [--alias <flow>:--<flag>=--<flow's flag>,...] [--name <command>=<flow>,...]

  write   writes <dir>/skills/<flow>/SKILL.md (on Cursor, skills/<plugin>-<flow>)
          for every base flow not excluded, and removes wrappers it wrote
          earlier for flows now excluded or gone
  check   writes nothing; exits 1 when a wrapper is missing, stale, or left over

  --host     the agent host the front end is a plugin for (default claude)
  --exclude  flows the front end answers itself; every wrapper sends the base's
             flows to those commands rather than to the base's files
  --alias    a flag the front end takes under its own name, passed on to
             that flow as the flow's (ready:--claude-review=--review)
  --name     another command name for a flow, written as a second wrapper
             beside the flow's own (merge=finish)`

export interface FrontEndArgs {
  /** Default `claude`. */
  host?: FrontEndHost
  plugin: string
  marketplace: string
  dir: string
  exclude: string[]
  /** Flags the front end takes under its own names. */
  aliases?: FlagAlias[]
  /** Other command names the front end answers flows under. */
  names?: CommandName[]
}

/** A template with the front end's names, and its notes, in place of the slots. */
export function fill(
  template: string,
  plugin: string,
  marketplace: string,
  notes = "",
): string {
  return template
    .replaceAll(NOTES_SLOT, notes)
    .replaceAll(PLUGIN_SLOT, plugin)
    .replaceAll(MARKETPLACE_SLOT, marketplace)
}

/** The base's wrapper templates for `host`, by flow id. */
export function readTemplates(
  base: string,
  host: FrontEndHost = "claude",
): Map<string, string> {
  const dir = path.join(base, templatesDir(host))
  if (!fs.existsSync(dir)) {
    throw new UsageError(
      `no ${host} wrapper templates in ${dir}: the installed dev-flows-base is older than this command, or ${base} isn't dev-flows-base`,
    )
  }
  const templates = new Map<string, string>()
  for (const flow of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, flow, "SKILL.md")
    if (fs.existsSync(file)) {
      templates.set(flow, fs.readFileSync(file, "utf8"))
    }
  }
  return templates
}

export interface FrontEndPlan {
  /** Wrappers to write: new or changed, by flow. */
  write: { flow: string; file: string; content: string }[]
  unchanged: string[]
  /** Wrappers this command wrote earlier that no flow wants any more. */
  remove: string[]
  /** Excluded flows the front end has its own skill or command for. */
  own: string[]
  /** Excluded flows nothing in the front end answers: base flows call them. */
  missing: string[]
}

/** The directory under `skills/` a flow's skill is in: on Cursor, `<plugin>-<flow>`. */
function skillDir(args: FrontEndArgs, flow: string): string {
  return args.host === "cursor" ? `${args.plugin}-${flow}` : flow
}

/** The flow a directory under `skills/` is for, undoing `skillDir`. */
function flowOfSkillDir(args: FrontEndArgs, name: string): string | undefined {
  if (args.host !== "cursor") {
    return name
  }
  const prefix = `${args.plugin}-`
  return name.startsWith(prefix) ? name.slice(prefix.length) : undefined
}

/** The front end's own skill or command named `flow`, when it has one. */
function ownFile(args: FrontEndArgs, flow: string): string | undefined {
  const name = skillDir(args, flow)
  return [
    path.join(args.dir, "skills", name, "SKILL.md"),
    path.join(args.dir, "commands", `${name}.md`),
  ].find((file) => fs.existsSync(file) && !isWrapper(file))
}

function isWrapper(file: string): boolean {
  return fs.readFileSync(file, "utf8").includes(WRAPPER_MARK)
}

/** What `write` would do to the front end at `args.dir`. */
export function planFrontEnd(
  templates: Map<string, string>,
  args: FrontEndArgs,
): FrontEndPlan {
  for (const [flag, value] of [
    ["plugin", args.plugin],
    ["marketplace", args.marketplace],
  ]) {
    if (!NAME.test(value)) {
      throw new UsageError(
        `--${flag} must be lowercase letters, digits, and dashes: ${value}`,
      )
    }
  }
  const unknown = args.exclude.filter((flow) => !templates.has(flow))
  if (unknown.length > 0) {
    throw new UsageError(
      `--exclude names no base flow: ${unknown.join(", ")} (flows: ${[...templates.keys()].join(", ")})`,
    )
  }
  const aliased = (args.aliases ?? []).filter(
    (alias) => !templates.has(alias.flow) || args.exclude.includes(alias.flow),
  )
  if (aliased.length > 0) {
    throw new UsageError(
      `--alias names a flow with no wrapper: ${aliased.map((alias) => alias.flow).join(", ")}`,
    )
  }
  const names = args.names ?? []
  for (const { name, flow } of names) {
    if (!templates.has(flow) || args.exclude.includes(flow)) {
      throw new UsageError(
        `--name ${name}=${flow} names a flow with no wrapper`,
      )
    }
    if (templates.has(name)) {
      throw new UsageError(
        `--name ${name}=${flow}: ${name} is a base flow's own name`,
      )
    }
    if (names.filter((other) => other.name === name).length > 1) {
      throw new UsageError(`--name gives ${name} twice`)
    }
    const own = ownFile(args, name)
    if (own) {
      throw new UsageError(
        `${own} is the front end's own ${name}, not a wrapper; delete it to answer ${name} with the ${flow} flow, or leave ${name} out of --name`,
      )
    }
  }
  const exclude = new Set(args.exclude)
  const plan: FrontEndPlan = {
    write: [],
    unchanged: [],
    remove: [],
    own: [],
    missing: [],
  }
  for (const [flow, template] of templates) {
    const file = path.join(args.dir, "skills", skillDir(args, flow), "SKILL.md")
    if (exclude.has(flow)) {
      if (fs.existsSync(file) && isWrapper(file)) {
        plan.remove.push(file)
      }
      if (ownFile(args, flow)) {
        plan.own.push(flow)
      } else {
        plan.missing.push(flow)
      }
      continue
    }
    const own = ownFile(args, flow)
    if (own) {
      throw new UsageError(
        `${own} is the front end's own ${flow}, not a wrapper; pass --exclude ${flow} to keep it, or delete it to use the base's`,
      )
    }
    const content = fill(
      template,
      args.plugin,
      args.marketplace,
      wrapperNotes(
        args.host ?? "claude",
        args.plugin,
        flow,
        args.exclude,
        args.aliases ?? [],
      ),
    )
    if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === content) {
      plan.unchanged.push(flow)
    } else {
      plan.write.push({ flow, file, content })
    }
  }
  const host = args.host ?? "claude"
  for (const { name, flow } of names) {
    const file = path.join(args.dir, "skills", skillDir(args, name), "SKILL.md")
    const content = fill(
      renameWrapper(templates.get(flow) as string, host, flow, name),
      args.plugin,
      args.marketplace,
      renamedNote(host, args.plugin, flow, name) +
        wrapperNotes(host, args.plugin, flow, args.exclude, args.aliases ?? []),
    )
    if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === content) {
      plan.unchanged.push(name)
    } else {
      plan.write.push({ flow: name, file, content })
    }
  }
  const named = new Set(names.map((entry) => entry.name))
  const skills = path.join(args.dir, "skills")
  if (fs.existsSync(skills)) {
    for (const name of fs.readdirSync(skills).sort()) {
      const file = path.join(skills, name, "SKILL.md")
      const flow = flowOfSkillDir(args, name)
      if (
        (flow === undefined || (!templates.has(flow) && !named.has(flow))) &&
        fs.existsSync(file) &&
        isWrapper(file)
      ) {
        plan.remove.push(file)
      }
    }
  }
  return plan
}

function baseRoot(): string {
  return path.resolve(import.meta.dirname, "..", "..")
}

function report(plan: FrontEndPlan, base: string, wrote: boolean): void {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(base, "flows", "manifest.json"), "utf8"),
  )
  printJson({
    base,
    contract: manifest.contract,
    [wrote ? "written" : "stale"]: plan.write.map((entry) => entry.flow),
    unchanged: plan.unchanged,
    [wrote ? "removed" : "leftOver"]: plan.remove,
    own: plan.own,
    missing: plan.missing,
  })
  if (plan.missing.length > 0) {
    console.error(
      `warning: the base's flows call ${plan.missing.map((flow) => `/<plugin>:${flow}`).join(", ")}, and nothing in the front end answers. Give it its own version, or stop excluding it.`,
    )
  }
}

function parse(rest: string[]): FrontEndArgs {
  const flags = parseFlags(rest)
  const host = flags.get("host") ?? "claude"
  if (!(FRONT_END_HOSTS as readonly string[]).includes(host)) {
    throw new UsageError(
      `--host must be one of ${FRONT_END_HOSTS.join(", ")}: ${host}`,
    )
  }
  return {
    host: host as FrontEndHost,
    plugin: requiredFlag(flags, "plugin"),
    marketplace: requiredFlag(flags, "marketplace"),
    dir: path.resolve(requiredFlag(flags, "dir")),
    exclude: (flags.get("exclude") ?? "")
      .split(",")
      .map((flow) => flow.trim())
      .filter(Boolean),
    aliases: (flags.get("alias") ?? "")
      .split(",")
      .filter((alias) => alias.trim() !== "")
      .map(parseAlias),
    names: (flags.get("name") ?? "")
      .split(",")
      .filter((name) => name.trim() !== "")
      .map(parseName),
  }
}

function main(): void {
  runSubcommand(
    process.argv.slice(2),
    USAGE,
    {
      write: (args: FrontEndArgs) => {
        const base = baseRoot()
        const plan = planFrontEnd(readTemplates(base, args.host), args)
        for (const { file, content } of plan.write) {
          fs.mkdirSync(path.dirname(file), { recursive: true })
          fs.writeFileSync(file, content)
        }
        for (const file of plan.remove) {
          fs.rmSync(file)
          const dir = path.dirname(file)
          if (fs.readdirSync(dir).length === 0) {
            fs.rmdirSync(dir)
          }
        }
        report(plan, base, true)
      },
      check: (args: FrontEndArgs) => {
        const base = baseRoot()
        const plan = planFrontEnd(readTemplates(base, args.host), args)
        report(plan, base, false)
        if (plan.write.length + plan.remove.length > 0) {
          process.exitCode = 1
        }
      },
    },
    parse,
  )
}

if (isMain(import.meta.filename)) {
  main()
}
