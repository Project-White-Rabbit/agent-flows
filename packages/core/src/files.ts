import fs from "node:fs"
import path from "node:path"
import { type Flow, flowTexts } from "./schema.js"

/** `{{file:path}}`: a file the plugin ships, at its path under the plugin root. */
export const FILE_PLACEHOLDER = /\{\{file:([^}]+)\}\}/g

/** A path inside the plugin: relative, with no `..` segment. */
export function isPluginPath(file: string): boolean {
  return (
    file.trim() === file &&
    file !== "" &&
    !file.startsWith("/") &&
    !file.split("/").some((part) => part === ".." || part === "")
  )
}

/**
 * The files a flow's prose points to with `{{file:path}}`, in the order they
 * first appear: scripts and references it ships beside its skills.
 */
export function flowFiles(flow: Flow): string[] {
  const files: string[] = []
  for (const { text } of flowTexts(flow)) {
    for (const match of text.matchAll(FILE_PLACEHOLDER)) {
      const file = match[1] as string
      if (!files.includes(file)) {
        files.push(file)
      }
    }
  }
  return files
}

export interface MissingFile {
  flowId: string
  file: string
}

/**
 * The `{{file:path}}` files of `flows` that aren't in the plugin at
 * `pluginDir`: a renamed script or a reference nobody added. A build fails on
 * any, as it does on a stale skill.
 */
export function missingFlowFiles(
  flows: readonly Flow[],
  pluginDir: string,
): MissingFile[] {
  return flows.flatMap((flow) =>
    flowFiles(flow)
      .filter(
        (file) =>
          !isPluginPath(file) || !fs.existsSync(path.join(pluginDir, file)),
      )
      .map((file) => ({ flowId: flow.id, file })),
  )
}
