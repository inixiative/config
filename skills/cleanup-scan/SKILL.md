---
name: cleanup-scan
description: Use after finishing a piece of work and before pushing it (the cleanupScanGate hook refuses `git push` until this has run on HEAD). Orchestrates the full `adversarials` 5-pass review suite (duplication, naming/vocabulary, correctness/security/style, architectural subtractor, cutouts & primitive invariance) plus recurring feedback checks, in-flight collision checks, doctrine drift, template parity, and leftovers, fixes what it finds, then records the scan.
---

# Cleanup Scan

## Why

Work sprawls faster than anyone reviews it: a helper that already exists, loose synonym drift, a second auth path, stale plumbing left behind after a refactor, or a port landing on code another branch is deleting. A green check records what ran. A reviewer can verify a fix and still miss a problem elsewhere in the change.

## Dispatch and acceptance

- **Send the scope.** Give each independent reviewer the full matching skill, original task, base and exact tree, `git diff origin/<default-branch>...HEAD`, uncommitted changes including new files, and access to surrounding code. Carry forward relevant user decisions and the closest sibling or central registry when it reflects an accepted decision. Explicitly separate user-requested requirements from agent-inferred corner cases, preferences, open questions, and machinery added to satisfy earlier review rounds so reviewers do not treat ratcheted scope as required. Keep the diagnosis out of the brief.
- **Check the verdict.** Ask each reviewer to state what they actually inspected, including the closest sibling, registry, or upstream library checked. A recheck of specific fixes closes only those findings. If it replaced a required full pass, rerun that pass on the full change. Record missing evidence as unverified and withhold acceptance until the reviewer has it.
- **Fix and rerun.** Reproduce findings, fix confirmed issues and rerun the affected passes until clean. Follow moved work into its new home and challenge any machinery added in response to review against the original requirements. Watch for the review-loop ratchet: if fixing review findings expands a new subsystem across rounds (adding files, state/retry layers, or cross-package plumbing beyond the original ask), re-run `review-subtractor` on the full diff against the original ask and escalate the scope-vs-cost trade-off to the user instead of hardening further.

## 1. Duplicates and parallel machinery (`review-dedupe`)

Run `review-dedupe`. Reproduce any claim that an existing primitive cannot handle the case.

## 2. Vocabulary and naming consistency (`review-naming`)

Run `review-naming`. Mention new vocabulary entries in the PR.

## 3. Base correctness, security & style consistency (`review-adversarial`)

Run `review-adversarial`.

## 3.5. Architectural Subtractor & Stale-Plumbing Sweep (`review-subtractor`)

Run `review-subtractor` before coding, again before merge and after every architectural or refactor round.

## 3.6. Cutouts & Internal Coherence (`review-cutouts`)

Run `review-cutouts`.

## 4. The reviews asked for most

Each comes from recurring process corrections (`~/code/inixiative/FEEDBACK-LOG.md`):

- **Overbuild and underbuild:** surface that earns nothing goes; a foreseen foundation need is built whole.
- **Defensive-code theater & Go-isms:** no `{ ok }` result unions + `*OrThrow` twins, no catch-and-rethrow, no hand-built errors the boundary already maps, no re-checking a library's contract; a guard lives once, in the primitive.
- **Special cases:** a carve-out for one input is a missing general rule. Restate the case another way; if it behaves differently, fix the rule.
- **Backwards compatibility:** none (pre-users). No aliases, dual-accept, or transitional code; a one-off data fix is a throwaway script.
- **The why:** every doc, plan, and PR states the problem it solves and the evidence that chose it.
- **History first:** before a design, search what was already decided (rulings ledger, git log, docs).
- **Backport:** a template change names how downstream forks get it, including any stored value that must change.

## 5. In-flight collisions

- Check open PRs (`gh pr list --state open`) and unmerged remote branches (`git branch -r --no-merged origin/<default-branch>`): diff overlapping files and read them.
- A branch that deletes, replaces, or rewrites what you changed means your work may target code that is going away. Stop and coordinate before pushing.
- In a fork, also check template's open PRs for the same concern rather than inventing a local version.

## 6. Doctrine drift

Re-read the repo's doctrine entrypoint and domain docs for every area the diff touches, then check the diff against them. Fix violations rather than relitigating rules.

## 7. Template parity (forks only)

For each changed file that also exists in template, diff it against template's default branch. A difference must be intentional; when it isn't, match template (or fix template if template is wrong).

## 8. Leftovers

Unused imports and exports, dead files, stale docs and comments, baselines or exemptions the change made unnecessary, debug output, files the change made obsolete, and any superseded fallbacks, helpers, branches, guards, routes, or tests left standing after an architectural change.

## 9. Verify and record

1. Commit the fixes.
2. Record the scan of the exact commit you will push:

```bash
bun run cleanup-scan:record
```

It refuses an uncommitted tree, runs `bun run check`, and records HEAD only when the check passes and the checkout did not change while it ran. A failure that predates the change is shown on the default branch, not assumed.

The gate compares that file to HEAD, so any later commit needs a new scan. In the report, name what each step found and fixed, or that it found nothing.
