import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { Flow, TARGETS } from "./__fixtures__/kit.js"
import { flowFiles, isPluginPath, missingFlowFiles } from "./files.js"
import { renderMarkdown } from "./render.js"

function makeFlow(body: string, id = "test"): Flow {
  return Flow.parse({
    schemaVersion: 1,
    id,
    title: "Test",
    frontmatter: { description: "Desc" },
    entries: { all: "main/a" },
    phases: [
      {
        id: "main",
        title: "Main",
        stepStyle: "headers",
        steps: [{ id: "a", kind: "action", title: "A", body, next: null }],
      },
    ],
  })
}

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true })
})

describe("{{file:path}}", () => {
  it("renders the file under the plugin root", () => {
    const flow = makeFlow(
      'Run `python3 "{{file:scripts/records.py}}"`, then read {{file:references/replay.md}}.',
    )
    expect(renderMarkdown(flow, TARGETS.claude)).toContain(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal shell variable in expected output, not a JS template
      'Run `python3 "${CLAUDE_PLUGIN_ROOT}/scripts/records.py"`, then read ${CLAUDE_PLUGIN_ROOT}/references/replay.md.',
    )
  })

  it("refuses a path outside the plugin", () => {
    expect(() =>
      renderMarkdown(makeFlow("Read {{file:../secrets.md}}."), TARGETS.claude),
    ).toThrow(/must be a path inside the plugin/)
  })

  it("lists a flow's files once each, in order", () => {
    const flow = makeFlow(
      "{{file:scripts/b.py}} and {{file:scripts/a.py}}, then {{file:scripts/b.py}} again.",
    )
    expect(flowFiles(flow)).toEqual(["scripts/b.py", "scripts/a.py"])
  })

  it("reports the files a plugin doesn't ship", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flow-files-"))
    dirs.push(dir)
    fs.mkdirSync(path.join(dir, "scripts"))
    fs.writeFileSync(path.join(dir, "scripts", "here.py"), "")
    const flows = [
      makeFlow("{{file:scripts/here.py}} and {{file:scripts/gone.py}}", "one"),
      makeFlow("{{file:../out.md}}", "two"),
    ]
    expect(missingFlowFiles(flows, dir)).toEqual([
      { flowId: "one", file: "scripts/gone.py" },
      { flowId: "two", file: "../out.md" },
    ])
  })

  it("takes only plain paths inside the plugin", () => {
    expect(isPluginPath("scripts/a.py")).toBe(true)
    for (const bad of ["", "/abs", "a/../b", "a//b", " a"]) {
      expect(isPluginPath(bad), bad).toBe(false)
    }
  })
})
