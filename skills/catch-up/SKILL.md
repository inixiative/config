---
name: catch-up
description: Re-enter an old or paused thread/branch with minimal cognitive load, or cleanly drop obsolete work. Trigger immediately whenever the user says "catch up" or "catch me up".
---

# Catch Up

## Why

Returning to a paused thread or stale branch burns context reconstructing git history, checking whether the problem still exists, and untangling drift — or worse, reviving work that `main` or a sibling session already solved. Checking live state first, then either cleanly dropping dead work or modernizing live work into a 15-second plain-English brief, gets the user straight back into flow.

A "catch up" request authorizes closing this thread's own PRs and issues, posting a teammate handoff comment, rebasing this thread's own branch onto the latest base with `--force-with-lease`, cleaning up task-started resources, and settling on Drop. Never merge or close a teammate's or another session's PR, never force-push the default branch, never bypass hooks, and never use `git stash`.

---

## 1. Check Whether the Work Is Still Needed

Fetch latest `origin` and verify against live GitHub, the current default branch, and any active session tracker (e.g. `COORDINATION.md` if present):

- Was our PR already merged or closed? (For squash merges, check GitHub PR state or `git merge-tree --write-tree origin/<default> <branch>` — `git cherry` can miss squash-merged work.)
- Does the problem still exist on the default branch, or was it fixed, removed, or obsoleted by newer architecture?
- Is a teammate or sibling session already further along (merged fix or further-along open PR)?
- Is it still significant enough to deserve the user's attention?

Choose **DROP** only when the evidence is clear. Choose **CONTINUE** when the work is still needed or when dropping is a borderline call.

---

## 2A. DROP — Close, Notify, Clean Up, Settle

1. **Close:** Close this thread's open PR(s) and obsolete issues we opened, with a concise one-line reason. If closing in favor of a teammate's *open* PR, leave the shared bug/feature issue open for their PR to close.
2. **Notify:** If closed in favor of a teammate's open PR, comment on their PR linking ours, stating ours was closed in favor of theirs, and asking them to let the user know directly if theirs won't merge. Keep every GitHub comment direct (lead with the conclusion, cite the link or check) and verify it contains no secrets or private details before posting.
3. **Clean up:**
   - Stop task-started processes and resources (dev servers, watchers, tunnels, preview processes, temp databases/branches) strictly by recorded handle (task ID, PID after verifying its command line, DB/branch name) — never by port, process name, or pattern.
   - Remove only this thread's own worktree and local branch when clean: use the repo's worktree script when present (`bun run worktree:destroy <name>`, see `inixiative-worktrees`), otherwise `git worktree remove`. Never touch another session's worktree or uncommitted user-owned edits.
   - Remove this thread's claim row from `COORDINATION.md` if present and owned by this thread.
   - Leave shared data, unhandled items, and user-owned dirty worktree files untouched and note them in the receipt.
4. **Settle:** If every close, comment, and cleanup step succeeded, settle the thread (in Foundry, call `set_status` with `{ status: "done", text: "<one-line drop receipt>" }`) and post a brief receipt. On any failure, report the blocker and leave the thread unsettled (in Foundry, `set_status` `blocked` or `needs-you`).

---

## 2B. CONTINUE — Modernize and ELI5

1. **Modernize:**
   - Check base-branch changes since divergence for **conceptual conflicts** (changed APIs, invariants, schemas/rules, or deleted/moved paths) — a clean rebase does not prove the implementation still fits.
   - If the goal still holds but the implementation no longer fits, stop before pushing and note the smallest credible rewrite in the ELI5.
   - Otherwise rebase onto the freshly fetched base (if the active worktree has uncommitted user edits, use a fresh isolated worktree — via `bun run worktree:create` where available — instead of `git stash`), verify intent with `git range-diff`, run focused checks for the touched area, and push the feature/PR branch with `--force-with-lease=<branch>:<pre-rebase-sha>`. If a repo push gate requires a fresh check/scan after rebase, run it or report that it is pending — never bypass hooks.
   - With no PR yet, rebase a clean local branch onto latest base and leave dirty edits untouched.
   - Update this thread's row in `COORDINATION.md` if present.
2. **ELI5:** Leave the thread unsettled (in Foundry, call `set_status` `needs-you` with the one-line decision if user input is required) and summarize in plain English so the user can scan it in 15 seconds (no commit logs or diff play-by-play):
   - **What this is:** one sentence on the problem and why it still matters.
   - **Where it's at:** PR/issue link, what's built, rebase/rework status, and live CI/review state.
   - **What's left:** 1–3 bullets on actual blockers or remaining work.
   - **Next step:** one concrete action or single decision, recommendation first.
