---
description: Open the page the current work changed in a browser, on this worktree's dev server (starting it when it isn't running): the workspace app's browser, else this session's browser tools, else the system's. Use it when the person wants to watch the work in a browser (to see, try, check, or test it there), before driving the page any other way (no ad hoc headless browser or script); then it tries what they asked in that same browser. Not for running the test suite or the repo's e2e tests.
argument-hint: "[<page path, URL, or description> | help] [<what to try>]"
---

<!-- Generated: sends /__FRONT_END_PLUGIN__:preview to the preview flow in dev-flows-base. Do not edit by hand. -->

# /__FRONT_END_PLUGIN__:preview

This command's instructions are in the dev-flows-base plugin.

1. **Find dev-flows-base.** Take the directory from the first of these that gives one:
   - the session start, which names the directory it's installed in;
   - in a shell, `echo "$DEV_FLOWS_BASE"`;
   - in a shell, `node -e 'const f=require("fs"),p=require("path");const d=process.env.CLAUDE_CONFIG_DIR||p.join(require("os").homedir(),".claude");const all=Object.entries(JSON.parse(f.readFileSync(p.join(d,"plugins","installed_plugins.json"),"utf8")).plugins).filter(([k])=>k.startsWith("dev-flows-base@")).flatMap(([,v])=>v);const r=x=>{try{return f.realpathSync(x)}catch{return x}};const c=r(process.cwd())+"/";const e=all.find(e=>e.projectPath&&c.startsWith(r(e.projectPath)+"/"))||all.find(e=>e.scope==="user");if(e)console.log(e.installPath)'`, which prints where Claude Code installed it (for a session where its startup hook didn't run).

   When none gives one, stop: dev-flows-base isn't installed. Tell the user to run `claude plugin install dev-flows-base@agent-flows` and start a new session.
2. **Check it's one this plugin can follow.** Its flow contract is the one the session start names, else the `contract` in `<that directory>/flows/manifest.json`. When it isn't 1, stop: __FRONT_END_PLUGIN__ is out of date for the installed dev-flows-base. Tell the user to run `claude plugin update __FRONT_END_PLUGIN__@__FRONT_END_MARKETPLACE__` and start a new session.
3. **Follow the flow.** Read `<that directory>/flows/claude/preview/flow.md` with the Read tool and follow it to the end, as the caller `__FRONT_END_PLUGIN__` (its commands are `/__FRONT_END_PLUGIN__:<name>`), with these arguments: $ARGUMENTS

   When `echo "$DEV_FLOWS_BASE"` printed nothing, write that directory in place of `$DEV_FLOWS_BASE` in every command the flow gives.__FRONT_END_NOTES__
