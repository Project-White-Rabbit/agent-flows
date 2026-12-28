import { hookField } from "../hooks.ts"
import type { FieldPattern, SectionSpec } from "../types.ts"

const THREADS: FieldPattern = {
  regex: /^(allow|bots|all)$/,
  hint: "`allow`, `bots`, or `all`",
}

/** A source-control login, a bot's with its `[bot]` suffix or without. */
const LOGIN = /^[A-Za-z0-9][A-Za-z0-9._-]*(\[bot\])?$/

const SYNC: FieldPattern = {
  regex: /^(full|remote)$/,
  hint: "`full` or `remote`",
}

/** A command of the front end, by name: `review` for `/<plugin>:review`. */
const COMMAND: FieldPattern = {
  regex: /^[a-z0-9][a-z0-9-]*$/,
  hint: "a command's name, like `review`",
}

const EVALUATION: FieldPattern = {
  regex: /^(pass|flag)$/,
  hint: "`pass` or `flag`",
}

const ISSUE_ON_MERGE: FieldPattern = {
  regex: /^(close|tracker|leave)$/,
  hint: "`close`, `tracker`, or `leave`",
}

export const finish: SectionSpec = {
  path: "finish",
  name: "Merge",
  purpose:
    "Whether finish closes the issue itself, and the repo's own steps before finish lands a branch, before its CI wait, and after, and its teardown when there's nothing to land, for checks and cleanup no integration covers",
  fields: [
    {
      key: "issueOnMerge",
      description:
        "What happens to the pull request's issue when it merges. `close` (the default): sync links it with the issue tracker's closing form (`Fixes <ID>`) and finish's close-out moves it to done. `tracker`: the closing form, but finish leaves the issue to the tracker's own integration with the source-control host (one that moves it to a state of its own, like In QA). `leave`: the linking-only form (`Part of <ID>`) and no close-out, so merging leaves the issue's state alone. When finish has nothing to land, there's no merge for the tracker's integration to act on, so `close` and `tracker` both have finish move the issue to done itself; `leave` still leaves it",
      example: "leave",
      pattern: ISSUE_ON_MERGE,
    },
    {
      key: "requireAllChecks",
      type: "boolean",
      description:
        "Wait on every CI check, not only the ones the base requires, and refuse to merge while any failed or was cancelled (default false: the host decides which failures block). `ready.ignoreChecks` still leaves its checks out",
      example: true,
    },
    {
      key: "unresolvedThreads",
      description:
        "Unresolved review threads that stop a merge: `allow` (the default: only what the host's own rules block), `bots` (any automated reviewer's), or `all` (anyone's)",
      example: "bots",
      pattern: THREADS,
    },
    {
      key: "blockingReviewers",
      type: "string[]",
      description:
        "Logins whose unresolved review threads stop a merge, whatever `unresolvedThreads` says: for a repo where only one automated reviewer's threads should block (`github-advanced-security`, CodeQL's). A login matches a thread's first comment's author, case aside, with or without `[bot]`",
      example: ["github-advanced-security"],
      check: (value) =>
        Array.isArray(value) &&
        value.every((login) => typeof login === "string" && LOGIN.test(login))
          ? undefined
          : "must list logins (`github-advanced-security`, `claude[bot]`)",
    },
    {
      key: "runReady",
      type: "boolean",
      description:
        "Run `ready loop` before the CI wait when ready has never run on the branch, so its cleanup, checks, and CI fixes happen before anything lands (default true). `false` never runs it; the `no-ready` argument skips it for one run. With `finish.sync: remote` it never runs, since ready pushes",
      example: false,
    },
    {
      key: "requireClean",
      type: "boolean",
      description:
        "Refuse to merge with uncommitted changes even when the branch has no pull request yet, before finish's own sync could commit them (default false: with no pull request, finish runs sync, which commits what's uncommitted)",
      example: true,
    },
    {
      key: "ciTimeout",
      type: "number",
      description:
        "Minutes finish waits for CI on the commit it lands to settle (default 30). `0` doesn't wait: finish reads the checks once and stops while any it would wait on is still pending, for a team that lands only what CI already passed (run finish again once it settles). A catch-up then stops too, since its new head's CI has only started",
      example: 45,
      min: 0,
    },
    {
      key: "catchUps",
      type: "number",
      description:
        "How many times one finish run catches the branch up to a base that moved while it waited on CI (a `behind` or `conflicting` merge state), syncing, pushing, and waiting for CI on the new head again before it merges (default 3). `0` never does: finish stops for the user to sync. Only with `sync: full`, and only for a single branch, never a stack; a catch-up that had to resolve a conflict stops once it has pushed, so a person sees the resolution before it lands",
      example: 5,
      min: 0,
      check: (value) =>
        Number.isInteger(value) ? undefined : "must be a whole number",
    },
    {
      key: "watchDeploy",
      type: "boolean",
      description:
        "After the merge, watch the deployment of the commit it landed (through the `deployments` integrations) until it succeeds or fails, and report each step (default false)",
      example: true,
    },
    {
      key: "deployTimeout",
      type: "number",
      description:
        "Minutes the deploy watch waits for the deployment to succeed or fail before reporting it still pending (default 30)",
      example: 40,
    },
    {
      key: "deployLogLines",
      type: "number",
      description:
        "When a watched deployment fails, the last this many lines of each failed step's log (through the source-control `checkLog` op) lead the report (unset: no log, only the steps and the deployment's link)",
      example: 120,
    },
    {
      key: "sync",
      description:
        "How finish syncs the branch before its CI wait: `full` (the default) runs the whole sync, which catches the branch up to its base and pushes; `remote` refreshes only the pull request and its issue, so finish pushes nothing, and a branch that's behind, conflicting, or has unpushed commits stops for the user to sync first. `remote` keeps the commit CI and a recorded review saw as the one that lands",
      example: "remote",
      pattern: SYNC,
    },
    {
      key: "requireEvaluation",
      description:
        "Gate the merge on evaluate's recorded verdict (`evaluate.record`) for the commit that lands: `pass` merges only on a pass, and a flag needs the user's explicit go-ahead; `flag` merges on a pass or a flag. With no verdict, or one on an older commit, finish runs evaluate (recording its verdict) and gates on that; a `stop` stops the merge. With `evaluate.scope: delta`, a verdict carries to the head when the branch only took in its base",
      example: "pass",
      pattern: EVALUATION,
    },
    {
      key: "evaluateWith",
      description:
        "The command finish runs for the gate when the head has no recorded verdict, in place of evaluate: the name of a front end's own review (`review` runs `/<plugin>:review`), for a team whose review isn't evaluate. That command records its verdict the way evaluate does, with `evaluate.ts record` (and `evaluate.ts scope` for what to review), so the gate reads it (default `evaluate`)",
      example: "review",
      pattern: COMMAND,
      needs: "requireEvaluation",
    },
    hookField("finish.before"),
    hookField("finish.beforeCi"),
    hookField("finish.after"),
    hookField("finish.cleanup"),
  ],
  lookup:
    "Leave it out when merging needs nothing of the repo's own. Set `requireAllChecks` when the team never merges past a failing check, required or not; `unresolvedThreads` to `bots` when an automated reviewer's open thread should block, or `blockingReviewers` when only some reviewers' should (CodeQL's `github-advanced-security`); `runReady` to `false` when finish shouldn't run ready on a branch it never saw; `requireClean` when uncommitted work should never ride along with finish's own sync; `ciTimeout` when CI on the landing commit takes longer than 30 minutes, or to `0` when finish should land only what CI already passed; `catchUps` when the base moves so often that three catch-ups in one run aren't enough, or to `0` when finish should never catch up on its own; `watchDeploy` when merging to the base deploys, and a merge isn't done until that deploy is, with `deployTimeout` when the deploy can take longer than 30 minutes and `deployLogLines` when a failed step's log says more than its name; `sync` to `remote` when catching up shouldn't happen inside finish (a slow CI run, or a review gate on the head commit). Set `requireEvaluation` when nothing lands without a review of its head (with `evaluate.record`), and `evaluateWith` when that review is the front end's own command rather than evaluate. Set `issueOnMerge` to `tracker` when the tracker's integration with the host moves the issue on merge, `leave` when merging shouldn't move it at all (the team does by hand), `after` for teardown done by hand after a merge today (with `on: success`), `cleanup` only when a branch with nothing to merge needs other teardown than `cancel.after` (unset, finish runs `cancel.after`'s hooks then; `[]` runs none), `before` for a check that must pass before anything lands, `beforeCi` for a commit that must land with the merge (a changelog entry)",
}
