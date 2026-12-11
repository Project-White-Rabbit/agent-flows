---
description: Mock up a UI from a description, as a clickable page in the look of the team's design system, and show it to the person wherever this session can (a hosted page, the team's design tool, or a browser), then iterate on it from their feedback. For exploring a UI, not building production components; it writes in the working tree only when the team keeps its mockups there (pages in `prototype.dir`, a record of each in `prototype.index`), and never commits.
argument-hint: "[<description of the UI> | design [<design link>] | stop | help]"
---

<!-- Generated: sends /__FRONT_END_PLUGIN__:prototype to the prototype flow in dev-flows-base. Do not edit by hand. -->

# /__FRONT_END_PLUGIN__:prototype

This command's instructions are in the dev-flows-base plugin.

1. **Find dev-flows-base.** Take the directory from the first of these that gives one:
   - the session start, which names the directory it's installed in;
   - in a shell, `echo "$DEV_FLOWS_BASE"`;
   - in a shell, `node -e 'const f=require("fs"),p=require("path");const d=process.env.CLAUDE_CONFIG_DIR||p.join(require("os").homedir(),".claude");const all=Object.entries(JSON.parse(f.readFileSync(p.join(d,"plugins","installed_plugins.json"),"utf8")).plugins).filter(([k])=>k.startsWith("dev-flows-base@")).flatMap(([,v])=>v);const r=x=>{try{return f.realpathSync(x)}catch{return x}};const c=r(process.cwd())+"/";const e=all.find(e=>e.projectPath&&c.startsWith(r(e.projectPath)+"/"))||all.find(e=>e.scope==="user");if(e)console.log(e.installPath)'`, which prints where Claude Code installed it (for a session where its startup hook didn't run).

   When none gives one, stop: dev-flows-base isn't installed. Tell the user to run `claude plugin install dev-flows-base@agent-flows` and start a new session.
2. **Check it's one this plugin can follow.** Its flow contract is the one the session start names, else the `contract` in `<that directory>/flows/manifest.json`. When it isn't 1, stop: __FRONT_END_PLUGIN__ is out of date for the installed dev-flows-base. Tell the user to run `claude plugin update __FRONT_END_PLUGIN__@__FRONT_END_MARKETPLACE__` and start a new session.
3. **Follow the flow.** Read `<that directory>/flows/claude/prototype/flow.md` with the Read tool and follow it to the end, as the caller `__FRONT_END_PLUGIN__` (its commands are `/__FRONT_END_PLUGIN__:<name>`), with these arguments: $ARGUMENTS

   When `echo "$DEV_FLOWS_BASE"` printed nothing, write that directory in place of `$DEV_FLOWS_BASE` in every command the flow gives.__FRONT_END_NOTES__
