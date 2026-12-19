---
name: review-cutouts
description: Part 5 of the `adversarials` 5-pass review suite. Use whenever asked to run "adversarials", before reporting or merging any non-trivial diff, and after architectural changes. Forces the reviewer to first articulate in its own words why cutouts and parallel copies destroy global invariance, then audits the diff and touched boundaries for cutouts, local `try/catch` rot, wrong-layer caller invariants, and premature door-closing on shared seams.
---

# Cutouts & Internal Coherence Review

## Mandatory Step 0 — Answer First (Before Reading Any Diff)

Before inspecting a single line of code, answer this question in your own plain words (3–6 sentences) at the top of your review:

> **Why are cutouts and parallel copies around primitives bad, and what breaks across a codebase the moment a primitive has even one cutout?**

Do not paste slogans or skip this step. A primitive lets every caller believe a guarantee ("this always holds") without reading every implementation. A **cutout** (bypass flag, escape hatch, provider/operation special-case, hand-rolled builder wrapper, silent skip) breaks invariance from the inside; a **parallel copy** breaks it from the outside. Once even one cutout exists, the guarantee becomes "holds unless…", callers have to audit implementations again, and the first exception makes the second one cheap (`docs/standards/ENGINEERING_DOCTRINE.md` §6; `docs/standards/GREAT_PROGRAMMER.md` Principle 5).

## Step 1 — Audit the Diff and Touched Boundaries

Read the full outgoing diff and the primitives it touches. Do not excuse a cutout because tests pass, because it is small, or because an earlier pass missed it.

Hunt specifically for:

1. **Special-case branches & manual kind switches around a primitive:** `if (provider === '...')`, `if (operation === '...')`, `if (kind === '...')`, manual `switch (ownerModel)` / `switch (targetModel)` or repeated per-model loops (`User`/`Organization`/`Space`) when a registry (`BINDABLE_OWNER_MODELS`, `PolymorphismRegistry`, etc.) or shared primitive already owns the kinds, or allowlist carve-outs in a generic executor, middleware, router, lens, or test parity check.
2. **Hand-rolled wrappers & reset/patch helpers bypassing a primitive:** constructing an object manually (`Object.assign(fn, { definition })`, raw SQL beside the scoped client, raw HTTP beside `makeApiOperation`), or bolting a reset/clear/re-apply helper (e.g., `resetPermixForActor` clearing and mutating a shared instance beside `applyPermissions`/`permixOf`) instead of going through the primitive's own fresh-build/replace path or extending it at its own level.
3. **Provider- or product-specific knowledge leaked into a generic primitive:** generic layers (`@inixiative/signet`, shared middleware, lens engines, ReBAC) carrying provider/product names, keys, or policy literals.
4. **Policy hard-coded outside the rule/lens syntax:** access or path restrictions enforced in a wire schema, controller `if`, or validator instead of the permission/lens primitive.
5. **Silent skips and inconsistent enforcement:** a guard applied on two of four paths (e.g., list/search but not direct read), a fallback that turns a missing/corrupt input into an empty default, or a lookup table whose missing entry skips a check instead of failing closed.
6. **Parallel copies:** a second input parser, error mapper, token resolver, registry, or filter living beside an existing primitive.
7. **Premise smell:** when a cutout exists because a primitive lacks a real concept (e.g., "which auth identity an operation runs as"), name the missing primitive concept rather than accepting the `if` branch.
8. **Local `try/catch` and defensive-code rot:** inspect every `try/catch` and fallback added in the diff — if it hides a race, maps an error the error boundary should own, or catches/rethrows without a real boundary action, flag it to delete and fix the owning layer (error boundary, lock, transition, hook). Local `try/catch` blocks create opaque seams that force the next caller to stack more defensive code.
9. **Wrong-layer invariants, over-broad scope wrappers & misplaced domain helpers:** flag any invariant enforced in individual services/controllers that silently breaks if a 3rd caller is added without reading this PR (belongs in a DB hook, schema, lock, or boundary); any scope wrapper (`db.withoutDeleted`, `db.withDeleted`, transactions, locks) that wraps unrelated reads or target-record hydration beyond the exact queries it governs; any domain plumbing (clock/bridge-key constants, pure AST/condition transforms) living ad-hoc at the top of one consumer service file instead of its owning package/utils; and any rigid enum or restrictive allowlist on a shared/template seam that forecloses obvious extensions when deferring speculative code is enough.

## Classification

Classify every finding strictly as:
- **Cutout introduced in this diff** — blocking; show how to remove it through the existing primitive or name the primitive-level change needed.
- **Pre-existing cutout deepened in this diff** — flag explicitly how this diff made an existing cutout worse.
- **Clean** — areas verified to have zero cutouts.

## Rules

- **Never rubber-stamp.** Even on a clean diff, name the primitives touched and the boundary checks you verified.
- **Never suggest hardening a cutout.** If a cutout has a bug, the fix is removing the cutout, not adding guards to it.

## Output Format

1. **Verdict:** `APPROVE` or `REQUEST_CHANGES`
2. **Step 0 (Why Cutouts Break Invariance):** 3–6 sentences in your own words.
3. **Cutouts Introduced in This Diff:** each with `file:line`, which primitive invariant it breaks, and the clean primitive-level shape.
4. **Pre-Existing Cutouts Deepened:** each with `file:line` and what deepened it.
5. **Clean:** primitives and boundaries verified cutout-free.
