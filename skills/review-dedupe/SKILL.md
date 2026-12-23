---
name: review-dedupe
description: Part 3 of the `adversarials` 5-pass review suite. Use whenever asked to run "adversarials" or before reporting non-trivial work or publishing any package. Runs a full-package and cross-repo duplication audit by building a concept inventory across the whole repo, lower-level libraries, and sibling repos first — requiring an actual run before accepting any "it doesn't fit" claim.
---

# Full-Package & Cross-Repo Duplication Audit

## Why

Parallel machinery is the biggest source of drift across a multi-repo codebase. A diff-only review misses helpers that already live elsewhere in the package, in a lower-level library, or in a sibling repo — and verbal claims that an existing primitive "doesn't quite fit" routinely collapse the moment the case is actually run against it (`docs/standards/ENGINEERING_DOCTRINE.md` §3).

## Scope

Your scope is the **entire package, lower-level `@inixiative/*` libraries, standard utilities (`es-toolkit` core), and sibling repos** — never just the diff in isolation.

## Procedure

1. **Inventory first (by concept, not name):**
   - List every distinct job the diff performs (traversal, caching, locking, validation, auth/permissions, serialization, error mapping, query building, object/collection transforms, UI state, CLI parsing, etc.).
   - Search by concept across:
     1. The whole current repository (code search and map/index tools where available),
     2. Every lower-level internal library it depends on (check each library's `docs/VERBS.md` and `src/`),
     3. Sibling repositories where the same concern already has an owner.
   - Start from the intended outcome. Find who maintains the result at the last consumer, including during recovery. Look for owners that handle the same input or maintain the same result under a different trigger. Search the libraries by the decisions being made, even when they know nothing of the caller's transport.
   - Compare what the new path makes the consumer redo with what the existing path can refresh in place. Count how often the same decision gets recomputed. Check whether a narrow input causes unrelated work because the implementation discarded a more precise key. Trace a case where only part of the result changes.
   - Compare what each caller consumes with what the shared helper loads. Count expensive reads even when concurrent or cached. Check whether a bounded result can omit the very record the decision needs. Preserve fresh reads across locks and other changes in validity.
2. **Judge the diff against the inventory:**
   - Flag parallel implementations and avoidable repeated work.
   - Flag hand-rolled object/collection transforms where `es-toolkit` core already provides the operation (`docs/standards/CODE_STYLE.md` §3), and flag any `lodash`/`lodash-es` or `es-toolkit/compat` imports.
   - Flag the same job implemented in two repositories — **one repo owns it, the others consume it**.
3. **Enforce "run before claiming it doesn't fit":**
   - For each near-match, cite both call sites. Compare the triggers, how each identifies affected records, what gets shared, and when each result becomes valid. Try an input that should trigger one path but leave the other alone. Name exactly which step can be shared and which guarantee would be lost by merging the rest.
   - To clear a near-match, express the real case on the existing primitive and run it (or prove from its code/tests with exact line citations) why extending or composing it fails.
4. **Follow signature changes everywhere:**
   - When a shared helper or export changes, check callers, tests, docs, examples and tickets for stale references, copies or aliases.

## Output Format

1. **Verdict:** `APPROVE` or `REQUEST_CHANGES`
2. **Concept Inventory Checked:** short table mapping each touched concept → existing primitives/repos searched.
   Include the input and result owners, the downstream trace, and evidence for sharing or separating each near-match.
3. **Duplication Findings:** for each finding — affected path, repeated work, existing owner if any, and what can be removed or shared.
