import type { SectionSpec } from "../types.ts"

export const audit: SectionSpec = {
  path: "audit",
  name: "Audit",
  purpose:
    "How many times `audit loop` goes over the same work. What it reviews by and checks with come from `evaluate.instructions` and `ready`",
  fields: [
    {
      key: "maxPasses",
      type: "number",
      description:
        "The most audit passes one `loop` run makes: on the last one it audits and reports, and fixes nothing more, so no fix goes unaudited, and `1` only audits (default: no cap; loop stops when a pass finds nothing to fix, a fix doesn't hold, or it stops making progress)",
      example: 5,
    },
  ],
  lookup:
    "Leave it out to let `audit loop` run until a pass finds nothing to fix or it stops making progress. Set `maxPasses` to bound what a loop run can cost. The repo's review rubric is `evaluate.instructions`, and the commands audit checks its fixes with are `ready.checks` and `ready.tests`, so neither is set again here",
}
