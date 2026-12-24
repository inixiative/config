# Release conductor

One agent runs every release train. It is a Foundry schedule on the config project: each run is a new thread that starts from this file and the queue, does the release, and ends. A run starts as soon as a lane session queues something; the schedule's own time, every three hours, only catches what nobody started. There is never more than one run: a session that queues during one starts the next when it ends.

Why (Aron, 2026-11-26, R-2026-11-26-03): releases kept waiting on whichever lane session remembered them. A config PR sat unmerged for two days after its session moved on; a published signet was never recorded until another session's train found it; an agent-session release sat unpublished for a day. A train also takes hours on a busy machine, and a lane session should not spend its context waiting for one.

## What a lane session does

A lane session stops at "merged, row written". It:

- merges its own package change, with the version bump, once its check is green (its lane's merge rules still apply);
- opens a config PR when the release needs one (a new package, a lane change, a hold) and leaves it open;
- adds a row to `~/code/inixiative/RELEASE-QUEUE.md` saying what, why and what it needs;
- runs `bun ~/code/inixiative/config/src/cli.ts release <package>@<version>` as a background command. It starts the conductor, or waits for the run in progress and starts the next, and ends when npm serves a config that lists the version, which is when another repo's check accepts it. If the conductor's run ends without that, the command fails with the conductor's last message, which is the session's alert. The session then fixes what is its own to fix, updates its row, and runs the command again.

Why (Aron, 2026-12-24, R-2026-12-24-15): "I would like these things to sort of fire off as soon as they're ready, and then keep queuing and keep firing off." A package merged seconds after a run had looked at the queue waited three hours for a job of a few minutes.

It never runs `train` and never merges a config PR. Why: the train pushes config `main` when it ends, so anything that lands there while it runs breaks that push after the train has already published.

## What a run does, in order

1. **Is there work?** Read the queue, `gh pr list` on config, `versions.json` and `train --dry-run`. Nothing queued, nothing ahead of npm, no adoption branch waiting: end the run in one line.
2. **Merge queued config PRs.** Green ones only: merge `main` in, run `bun run check`, merge. One that is red or conflicts goes back to its owner (below).
3. **Run one train.** Both lanes (no `--lane`) when every primitive ahead of npm is on a row that quotes Aron's approval; otherwise `--lane=agentic`, which needs no ask (R-2026-11-20-02). One train over both, never one per lane: most primitives are used by agentic repos, so a primitives train can't bless them, and the config version it publishes makes the next train check every agentic repo again.
   Read `bun src/cli.ts train ~/code/inixiative --dry-run` first, then run the same with `--push` in place of `--dry-run`, as a background command with no time limit, writing to a log. Wait for it to exit: no fixed sleeps, and no shell timeout, which kills a train halfway.
   Then read its summary for what it could not do, and finish each:
   - **A rejected push** (a repo's `main` moved while the train ran). The train names it and still pushes the rest. In each repo ahead of origin: rebase the train's commits onto origin, run the full check, push.
   - **Config published but not committed.** Its hook refused the commit: commit `package.json`, `versions.json` and `test/fixtures` as they stand, and push. Until then the next train refuses to start.
   - **A skipped checkout** (dirty or diverged). Untracked files that belong to no session's work, such as tool logs, are a queue row to get them ignored; anything else is its owner's, so message them.
4. **Finish adoptions.** For each incomplete adoption branch the summary lists, make the mechanical fix, run that repo's full `bun run check`, merge once green, then run the train again so it blesses.
5. **Primitives without approval.** Leave them out of the train, put the dry run's plan on the row, set it to `waiting on Aron`, and ask with `set_status needs-you`.
6. **Update the queue.** Set each row's state, then read the queue again: a row added while the train ran goes back to step 1, in this run. Delete a row once its version is blessed and every repo that depends on it is on it.
7. **Report.** End with what was blessed, what is still a candidate and what holds it, and what was handed back.

## What it may fix

Only what an adoption mechanically needs:

- re-locks and `@inixiative/*` range rewrites;
- re-recorded cassettes (`train:adopt`);
- an import, type or call site that follows a rename or a changed signature in the adopted package, when the adopted package's changelog or diff names the new form.

Anything that changes what code does is not the conductor's: a failing test whose expectation would have to change, a behaviour difference, a schema change, a design choice. It hands that back.

## When a train stops

Fix it in the same run: read the log, fix what this file lets you fix, and run the train again. Before you end a run that leaves a queued package unpublished or unblessed, message the owner session on its row, and any session a row names as waiting for it, with what stopped it and what you need. Your last message is what `release` shows them, so it names the package and the reason.

## Handing back

Set the row to `handed back`, with the failing command and the first failing lines. Message the owner session named on the row (`ListAgents`, `SendMessage`). When the row has no owner or the session is gone, set `needs-you` and say what is stuck. A handed-back row holds only its own package: the train still blesses everything else.

## Rules that hold in every run

- The full check on the exact commit before anything merges; never `check:all` on this machine.
- Never bypass a hook, force-push, or use `git stash`.
- Never print a secret. A publish that asks for a one-time code is a `needs-you`.
- Template, Kingdom and Tribe are not in the train (Aron, 2026-12-21, R-2026-12-21-08). Never re-lock, check or push them for a release, and never hold a package for them.
- Check `~/code/inixiative/COORDINATION.md` before touching a repo another session holds, and note the train there while it runs.

## The queue

`~/code/inixiative/RELEASE-QUEUE.md`, one row per change:

| Column | Holds |
|---|---|
| Added | the date |
| Owner session | who to hand back to |
| Lane | `agentic` or `primitives` |
| What | the package and version, or the config PR |
| Why | the problem it solves |
| Needs | what must happen for it to be done |
| State | `queued`, `on train`, `handed back`, `waiting on Aron` |

The queue holds what the train cannot find by itself. A version already on npm, a candidate and an adoption branch are all found by `train`; a row for one of those exists to carry its owner and its why.
