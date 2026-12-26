---
description: Implement a ticket (Jira, another tracker, or pasted text) in this Shopify theme (a winning A/B test, a feature, or a bug fix) from ticket to a QA'd draft theme. Resumable. Run it again with the same key to continue.
argument-hint: <TICKET-KEY> [stage] [--test]
disable-model-invocation: true
---

# /shopify-implement $ARGUMENTS

You are running the Shopify Implementation Kit for one ticket. Its key is a Jira key (ABC-123), another tracker's item number (Monday, Asana), or a short kebab-case name the dev picks. The work moves through nine stages. A script keeps track of where you are, so you never have to remember it.

## Every time, before anything else

1. No key given → run `node .claude/kit/kit.mjs list`, ask the dev which task to continue or which key to start, and stop until they answer.
2. `.claude/shopify-kit.json` missing → tell the dev to run `/shopify-setup` first, and stop.
3. Once per session, run `node .claude/kit/shopify.mjs cli-check`. If it reports problems (exit 2), tell the dev to run `/shopify-update`, and stop: the kit may no longer match the CLI. If it prints `warnings` (usually a theme login to renew), pass them on to the dev with the command they name, and go on. Also once per session, `node .claude/hooks/guard.mjs --mode-probe`: if it's blocked, tell the dev once, "This session's mode hides the kit's prompts, so store writes, deleting the draft and picking a theme will be refused mid-run. Shift+Tab to auto (recommended), default or accept edits before those steps," and go on.
4. Run `node .claude/kit/kit.mjs status <KEY>`. If it says "not started", run `node .claude/kit/kit.mjs start <KEY>`. Add `--test` when the arguments include `--test` or the dev calls it a test run.
5. The status names the current stage and the skill that owns it. **Load that skill with the Skill tool and do only that stage.**
6. When the stage's "Done when" holds, run `node .claude/kit/kit.mjs done <KEY> <stage>`. Gate stages also need `--answer "<the dev's words>"`. The script refuses if the stage's output is missing. Read its message, fix the gap, and run it again.
7. `done` (and `back`) print the new status: continue with the stage it names, the same way. Tell the dev in one line each time the stage changes, e.g. `✓ plan → approve · 2 things need you`.

Also:

- **A stage was named after the key** (e.g. `/shopify-implement ABC-123 qa`): use it only if status shows the earlier stages done. To redo an earlier stage, run `kit.mjs back <KEY> <stage> --reason "..."`.
- **After a compaction or in a new session:** run status first and continue from what it says, not from memory. If status still shows a stage you believe is finished, you skipped `done`: run it now. Never redo a gate the dev already answered.
- **Feedback after QA or handoff** (a QA bug sheet, a CRO or client comment, "fix X", at qa, accept, handoff or finished): a defect or a small change inside the plan's scope is a follow-up: `kit.mjs back <KEY> build --quick --reason "<the feedback in a line>"`, then do what status's FOLLOW-UP line says. A bug sheet the dev triages with a skill of their own (`dpm-bugs`): triage, the dev's go, then the follow-up. A changed requirement → `kit.mjs back <KEY> plan --reason "<feedback>"`, so the plan is approved again. Ask only when it could be either.
- **The dev wants to stop the task:** run `kit.mjs abandon <KEY> --reason "..."`, and walk them through the cleanup list it prints.

## Rules for the whole run

The rules every kit run shares (gates, `--answer`, talking to the dev, kit notes) are in `.claude/rules/runs.md` and `kit-runs.md`; they load once you touch the task folder. These are /shopify-implement's own:

- **Only the kit's skills run inside /shopify-implement:** the stage skill that status names, `shopify-plugin:shopify` for docs, `code-review` at build, at QA the `kit-browser` tools (storefront) and `claude-in-chrome` (editor and admin), and the dev's own bug-sheet triage skill (`dpm-bugs`) before a follow-up. Don't load other QA, dev or investigate skills, even when a hook or a skill description suggests them; `shopify-qa` replaces them.
- **Scope is the ticket.** Note other problems in the report instead of fixing them.
