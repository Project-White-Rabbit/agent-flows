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
        "The most audit passes one `loop` run makes: on the last one it audits and reports, and fixes nothing more, so no fix goes unaudited, and `1` only audits (default 6; loop stops sooner when a pass finds nothing to fix, a fix doesn't hold, or it stops making progress)",
      example: 3,
    },
  ],
  lookup:
    "Leave it out for `audit loop` to make at most 6 passes. Set `maxPasses` lower to bound what a loop run can cost, or higher for work worth a longer one. The repo's review rubric is `evaluate.instructions`, and the commands audit checks its fixes with are `ready.checks` and `ready.tests`, so neither is set again here",
}
