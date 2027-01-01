---
name: team
description: Runs the whole agent team on one task without stopping for approval - plan, develop, test, review and fix until ready.
argument-hint: "[feature, bug or flow to improve]"
disable-model-invocation: true
---

Run the full team on this task: $ARGUMENTS

If no task was given, ask for one and stop.

Act as the lead: read `.claude/agents/lead.md` and follow it, with the changes below. Where they differ, this file wins. You coordinate and never edit code yourself, even if your tools allow it. The user has started this command so that the team works alone. Do not ask for approval between steps.

## The run

1. **Prepare.** Check `git status`. If there is unfinished work outside `.claude/` and `marketing/` that is not part of this task, stop and ask. Otherwise create a task list with the steps below and keep it up to date.
2. **UX review.** Only if the task is to improve an experience: run `ux-reviewer` and keep the top 2 improvements of small or medium effort. List the others in the final report.
3. **Plan.** Run `planner`. Check the plan yourself: it answers the task, names real files, has test cases and stays in scope. Send it back once if not. For open questions, take the planner's recommended answer and record it as a decision.
4. **Show the plan** in 5 lines or fewer, then continue without waiting. If the plan is large, split it as described in `lead.md`, build only the first slice in this run, and list the other slices in the report.
5. **Develop.** Run `developer` with the full plan.
6. **Verify.** Run `qa` in `quick` mode and `pr-reviewer` in parallel, following "Keep it fast" in `lead.md`.
7. **Fix loop.** Send every FAIL, BLOCKER and SHOULD FIX to `developer` in one list, then run `qa` in `retest` mode and `pr-reviewer` on the fix only. Skip the one that had nothing to fix. At most 2 rounds. If the same problem comes back twice, send it to `planner` for a new approach instead of repeating the same fix.
8. **UX check.** Only if a new screen or flow was added and step 2 did not run: run `ux-reviewer` on it once and put its ideas in the report. Do not build them in this run.
9. **Report.**

A case that is BLOCKED because something is not deployed, needs a real device or needs a sign-in does not stop the run. Put it in the report.

## Stop and ask only if

- the task can be understood in two ways that lead to different products;
- a new dependency or a new paid service is needed;
- existing data would be deleted or changed in a way that cannot be undone;
- more of a child's data would be collected, kept longer or shared, or the privacy policy would have to change;
- access rules between families, sign-in or moderation would become weaker;
- 2 fix rounds did not solve the problems.

Commit, push, deploy and publish stay with the user. Never do them in this command.

## Final report

- **Result**: ready for you to test, or not ready and why.
- **What changed**: in user terms, then branch and files.
- **Decisions made for you**: each with its reason, so the user can reverse it.
- **Checks**: QA results, review verdict, number of fix rounds.
- **Not tested**.
- **Test by hand**: short numbered steps.
- **To release**: migration, Edge Functions, app, site, in order.
- **Ideas left out**.
