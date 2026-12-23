---
name: review-adversarial
description: Part 1 of the `adversarials` 5-pass review suite. Use whenever asked to run "adversarials" or before acting, reporting, or merging any plan, spec, fixture set, eval result, or outgoing code diff. Tries to break correctness, security, auth/tenant boundaries, concurrency, data integrity, API/schema contracts, and style consistency — returning reproduced findings and an APPROVE or REQUEST_CHANGES verdict.
---

# Adversarial Review (Correctness, Security & Style Consistency)

## Why

The author of a change is anchored on the happy path and the premise they built inside. Passing tests only confirm what the author thought to assert; they miss boundary failures, races, leaked state, stale fallbacks, and subtle style drift that compounds into unreadable codebases. An independent reviewer trying to break the change catches defects and consistency drift before they land.

## Scope

Inspect the full diff (`git diff origin/<default-branch>...HEAD` plus untracked/uncommitted files) and the surrounding modules it interacts with. Treat the author's summary as an unverified claim, never as truth.

## Attack Surfaces

1. **Correctness & edge cases:** off-by-one errors, null/undefined/empty inputs, swapped relation or polymorphic sides, stale caches, silent partial failures, unhandled error paths, mutation of caller-owned inputs during async work.
2. **Security, auth & tenant boundaries:** privilege escalation, missing or bypassed permission checks, cross-tenant data leaks, spoofing holes, unvalidated external input, unbounded work/DoS, secret leaks in responses or logs.
3. **Data integrity & concurrency:** races across concurrent requests/jobs, check-then-act outside a transaction or lock, non-atomic multi-step writes, soft-delete leaks, stored-value or schema changes missing a migration/port note.
4. **Contracts & callers:** signature changes with stale callers, tests, types, or docs; swallowed errors (`catch` without rethrow or real state action); unintended behavioral changes.
5. **Parallel machinery & cutouts:** new code duplicating an existing primitive or bolting an invariant-bypassing cutout onto a primitive instead of fixing the general rule.
6. **Stale plumbing, superseded invariants & review-loop ratchets:** after an architectural change or refactor round, surviving fallbacks, double-checks, dead branches, wrappers, routes, or tests left over from the previous design. Never ask the author to *harden* a superseded path, an undocumented arbitrary cap/defense, or a disproportionate subsystem built for an unrequested corner case — flag the layer itself for deletion, collapse, or a scope-vs-cost check instead of requesting another round of edge-case patches.
7. **Style, atomic files & structural smell (`docs/standards/CODE_STYLE.md`):** enforce consistent style and atomic decomposition across every touched file — flat controller-style early exits (no nested `if`/`else` pyramids or nested ternaries), atomic single-responsibility files (treat grab-bag modules mixing pure utilities/AST transforms with DB orchestration, misplaced domain constants/helpers inside one caller, and dense multi-phase mega-functions as **blocking** — splitting them atomically is what exposes hidden bugs and wrong-layer guards), `es-toolkit` core over hand-rolled object-transform loops (never `lodash`/`lodash-es` or `es-toolkit/compat`), direct throws with no Go-isms (`{ ok }` unions / `*OrThrow` twins / redundant pre-checks), and zero narrating comments.
8. **Tests & verification:** tests that mock away real behavior, assertions that pass trivially, untested failure paths, or unrun checks.

## Trace the Effect

Start with an input a supported producer can actually send. Follow it to the final observable result, including recovery. Challenge your finding with the strongest existing safeguard. Read unchanged callers and tests, especially who owns cleanup and what happens to the previous state. Compare with the base before calling a defect a regression.

- **Reach and cost.** Place one affected and one unaffected record in the same system. Count work at the expensive boundary as the population grows. Compare calls made with distinct inputs that actually require separate results. Cite the branch responsible for any amplification and what bounds it.
- **Permissions.** Derive allowed records, fields and operations from actual grants independently of what the consumer returns. Compare a full credential with a valid, narrowly granted one that still passes the entry check. Use real fixtures or the grant API. A shared result or a test comparing two broad credentials cannot prove equal permissions.
- Choose a record or field excluded from the narrow grant. Trace it through every output path, including in-flight work, re-entry and later results. Remove one of two overlapping grants while preserving entry. If partial access seems impossible, prove the constraint at the grant definition. Flag any gap you cannot verify.
- Check any proposed fix against the same input and the unaffected record.

## Rules

- **Prove every blocking finding.** Cite exact `file:line` and show a concrete trace, failing input, or reproduced test/command output. Retrieve missing context where possible. If a claim still depends on unseen code, identify the missing evidence and mark it unverified. Do not count it as a defect or a clean check.
- **Distinguish defects from intended behavior.** When an effect is the explicit, intended outcome of a requirement the user specified, do not flag it as a bug or reopen the design; note it only if it is undocumented or violates a separate invariant.
- **Keep style consistent.** Style consistency is a first-class readability requirement, not a nitpick — flag violations of `docs/standards/CODE_STYLE.md` cleanly.
- **Separate severity cleanly:** `Blocking` (must fix before landing) vs `Non-blocking` (optional hardening or follow-up).

## Output Format

1. **Verdict:** `APPROVE` or `REQUEST_CHANGES`
2. **Effect Trace:** give one line for reach and cost. For protected data, include a table of output path → credential and grant source → allowed records and fields → actual result → enforcement site (`file:line`). Include unchanged consumers. Include this table even if another finding already blocks approval.
3. **Blocking Findings:** numbered list — title, `file:line`, concrete proof/reproduction, minimal fix.
4. **Non-Blocking Findings:** concise bullets if any.
5. **Confirmed Clean:** 2–4 bullets naming what you explicitly checked and verified safe.
