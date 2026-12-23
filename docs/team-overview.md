# Shopify-Claude-Kit: team overview

What the kit is, why it works differently from a step-by-step automation, what it has done so far, and how the team adopts it. For installing, see the [README](../README.md). For daily use, see the guides installed into each repo: [theme kit](../.claude/README.md), [app kit](../app/.claude/README.md).

## In one line

A step-by-step automation does the work and hopes each step was right. This kit makes every step **prove** its result before the next one starts. The model does the work, scripts and hooks hold the bar, and the developer decides at two gates.

## What it is

Two kits for Claude Code, installed into the repos we already work in:

| Kit | Installed into | Main command | Ends with |
|---|---|---|---|
| Theme kit | Shopify theme repos | `/shopify-implement <KEY>` | A QA'd draft theme, the PR text, the client's Jira comment, and optionally a walkthrough video (`/shopify-video`) |
| App kit | Shopify app repos | `/app-implement <KEY>` | A verified branch, its deploy checklist, and a read-only live check after you deploy |

Both kits also answer questions read-only: `/shopify-investigate`, `/shopify-feasibility` and `/app-investigate`.

### How a run goes

```
Theme: intake → analyze → plan → [Gate 1: you approve the plan] → build → draft → qa → [Gate 2: you accept the result] → handoff
App:   propose → [Gate 1: you approve the scenarios] → build → verify → [Gate 2: you accept the result] → handoff → (live check after your deploy)
```

Between the gates Claude works alone. Each stage exit is checked by a script (`kit.mjs` / `app.mjs`), which refuses to move on without the stage's evidence.

## Step-by-step automation vs this kit

| | Step-by-step automation | This kit |
|---|---|---|
| "Done" means | The last step ran | Every stage recorded its evidence, and a script checked it |
| QA | Someone looks at it, or nobody does | Measured values per criterion (sizes, gaps, styles, states) at each viewport |
| Who checks the work | The one who did it | Separate agents that never saw the plan (blind QA) or that read only the ticket (outcome checker) |
| Safety | Instructions ("please don't push to main") | A hook that runs before every tool call and refuses, whatever the model thinks |
| Store changes | Run when the script reaches them | Shown to you first as exact GraphQL; only that exact text can run |
| Questions to you | Every step, or none | Only real choices, at two gates; the rest is decided from the ticket and the code, and listed |
| After a mistake | Same mistake next time | Each run writes kit notes; releases come from those notes |

## Core features: what, why, impact

Each feature exists because a real run needed it.

**1. Stages with gates.** The run is a state machine. `done <stage>` is refused until the required records exist: QA rows with measured values, reviews that actually ran, a hedge-free PASS.
- *Why:* agents call work done while saying "should work". The kit refuses a PASS hedged with "should", "likely" or "appears".
- *Impact:* a finished stage means its evidence exists, not that the model said so.

**2. QA measures, it doesn't judge.** A browser probe reads rendered geometry, visibility, applied styles and motion. Every QA row stores the measured value next to the expected one.
- *Why:* comparing a screenshot with a design by eye misses a 4px gap or a wrong font weight.
- *Impact:* you review numbers, not screenshots.

**3. Blind QA.** A second agent gets only the ticket, the design and the store, never the plan or the QA rows. It writes its own criteria from the ticket's words and the journeys around the change: Back, other markets, every add-to-cart path.
- *Why:* in VSD-384 all 20 of the kit's own rows passed, then the QA team found 3 bugs (Back button, links in embedded apps going to another market). The author's blind spots were in the tests too.
- *Impact:* bugs the author didn't think of are found before the client finds them.

**4. Independent reviewers.** An outcome checker compares the plan with the ticket before Gate 1, and the handoff with what the client will read.
- *Why:* in ASP-2069 a plan quietly replaced an action the ticket offered with a cart link; only the outside review caught it.
- *Impact:* fewer deliveries the client didn't ask for.

**5. A guard written as code.** A PreToolUse hook reads every command, file edit and browser page before it runs, in three tiers:
- **Refuses**, and says what to do instead: publishing or writing the live theme, pushing or merging into main, deploys and releases, reading secrets, the Shopify CLI outside the kit's wrapper.
- **Asks** for what's hard to undo: store mutations, settings, git commands that discard work, a Chrome page on a client site (once per site per session).
- **Logs** everything else worth a look.

It works in every permission mode. In bypass mode, what would ask is refused instead of passing silently.
- *Why:* an instruction is a wish the model can forget; a hook runs every time.
- *Impact:* one bad prompt can't publish over live, push to main or print a token.

**6. Sealed store changes.** A mutation prompt shows you the exact GraphQL and variables. The wrapper then runs only that text, checked by its hash.
- *Impact:* you approve exactly what runs.

**7. Scenarios first (app kit).** You approve concrete GIVEN / WHEN / THEN scenarios, each bound to the test or QA check that proves it, before any app code is written. Archived scenarios join a test ledger, so later changes can't silently break them.
- *Why:* code-first work ends in arguments about what was meant.
- *Impact:* you approve behaviour; the code has to prove it.

**8. Only the real decisions reach you.** The plan's § Decided lists what was read or measured and what was assumed. Only the open choices come to you at Gate 1. The client's own sentences are kept word for word.
- *Why:* long question lists get skimmed, and the one that mattered slips through.
- *Impact:* fewer questions, and each one matters.

**9. Shopify facts from fresh docs.** Before any Liquid tag, schema setting, Admin GraphQL field or extension API the repo hasn't used, the kit looks it up in Shopify's docs and validates every GraphQL operation.
- *Why:* a model's memory of Shopify's APIs is out of date and invents fields.

**10. The whole delivery, not just the build.**
- A follow-up lane keeps QA bugs and client comments inside the kit after handoff (`back <KEY> build --quick`).
- The handoff writes the PR text, the admin steps, the go-live order and the client's Jira comment.
- The app kit's live check is where a change is accepted on the client's checkout. After your deploy it replays the change's shopper-facing QA rows there, with the client's apps, checkout rules and market layouts. In ASP-1989 it found a 0px gap and four deploys that had rolled back an earlier change. ASP-2069 showed why replaying matters: it passed QA twice on the dev store, and only the client's checkout broke.

**11. The kit learns from real runs.** Each run writes kit notes (bugs, friction, missing pieces, mistakes). `export-logs.mjs` collects them, and every release starts from them. Changelog entries name the ticket that caused them.
- *Impact:* problems per task fell from 21–27 notes on the first runs to 4–6 lately.

## Results so far (December 2026)

- **Theme kit:** 10 implement tasks; 8 reached Gate 2 or were finished.
- **App kit:** 17 changes across 5 tickets; 14 archived.
- **Kit notes:** 182 in total. Per task they fell from 21–27 to 4–6.
- **Safety:** no incidents. The guard's top refusal is "Shopify CLI calls go through the kit", which is the wrapper doing its job.

## Rolling out to the team

**Theme kit: ready, in waves.**
- **Wave 1:** 5–8 developers, each paired with someone who has used it. Start with `/shopify-investigate` (read-only), then small tickets.
- **Everyone else:** after about two weeks, if wave 1 has no safety incidents, setup takes under an hour, and there are 3 or fewer kit bugs per task.

**App kit: pilot.** 0.7.0 fixes what ASP-2069 exposed: QA now measures through each transition, treats anything unexpected as a FAIL, and is accepted only on the client's checkout. The kit opens up after 3–5 runs on 0.7.0 reach the live check without QA misses.

**Before each wave:**
- [ ] **Branch protection on every client repo.** The guard runs only inside a Claude session with the kit; GitHub's branch protection stops a push to `main` from anywhere, for everyone. In each repo on GitHub, go to Settings → Branches (or Rules → Rulesets) → a rule for `main`: require a pull request, block force pushes, restrict deletions. You need admin rights on the repo.
- [ ] **A channel for "update now" messages.** The kit reminds people to update only every 15 days. After a safety fix, everyone runs `node Shopify-Claude-Kit/update.mjs`.
- [ ] **Exports from the current users** (`node Shopify-Claude-Kit/export-logs.mjs`), sent privately to the maintainer, so the next release learns from more than one person's runs.

## FAQ

**Why does it ask me so little?**
It decides what the ticket and the code already answer, and lists those decisions in the plan for you to read at Gate 1. It asks only what neither answers.

**Can I skip a gate or a check?**
Gates are your decision, so no. Some checks can be waived in your own words (`--answer "…"`), which is recorded and shows in the handoff.

**The guard blocked something harmless. What now?**
Follow its message. It always says what to do instead. Then tell the maintainer, or let your next log export show it: a refusal of a harmless command is a guard bug, and it gets fixed.

**Does it work on Windows?**
Yes. The kit is developed and tested on Windows (Git Bash and PowerShell).

**Where do my logs go?**
They stay in each repo's `.claude/logs/` on your machine. Nothing is uploaded. You choose to export them and send them privately; the kit repo is public, so logs never go into git.
