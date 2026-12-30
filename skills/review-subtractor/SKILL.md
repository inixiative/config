---
name: review-subtractor
description: Architectural subtractor review. Default per-PR mode (`R-2026-12-29-03`): one cheap diff-only pass on `claude-fable-5-2` (`effort: low`) in parallel with `review-adversarial`, answering 3 blunt questions (`[CUT]` / `[ESCALATE]`, max 4 findings, never looped). Full-subsystem mode: periodic audits, pre-coding plans, or explicit requests under a 30-50% deletion mandate.
---

# Architectural Subtractor Review

## Why

Iterative coding and review rounds naturally accrete locally reasonable layers — a wrapper here, a fallback there, an extra route or flag to patch an earlier turn — and architectural refactors routinely wire up a new invariant while leaving old plumbing alive beside it. Bug-hunting (`review-adversarial`) and line-level deduping (`review-dedupe`) rarely delete whole layers; bug-hunting often *hardens* bad shapes instead of deleting them. Code is read 10×–50× more than it is written, so an explicit subtraction pass is required to keep surface area small and honest (`docs/standards/GREAT_PROGRAMMER.md`).

## Default Per-PR Mode — Cheap Diff-Only Pass (`R-2026-12-29-03`)

Run **once per non-trivial PR in parallel with `review-adversarial`** on **`claude-fable-5-2` (`effort: low`)**, never looped.

### Scope & Dispatch
- Pass ONLY the task brief and the PR diff (`git diff origin/<default-branch>...HEAD` plus any new/uncommitted files). No multi-turn repo spelunking.
- Answer ONLY these three questions from the diff:
  1. **Dead / parallel surface left behind:** Did this diff add a new method, helper, type, or pattern while leaving an old/superseded one alive beside it — or leaving redundant old call-site syntax/casts in touched files that the diff's own changes already made unnecessary?
  2. **Downstream scraping / hardcoded mapping:** Is anything in this diff parsing names, regexing strings, or maintaining a hardcoded list downstream to reconstruct structure that an upstream layer (e.g., generator input, route/schema definition, or owning library) already knows or could emit directly?
  3. **Value vs. surface check:** Name the largest new abstraction or widest refactor in the diff. If you deleted it, what real bug or meaningful complexity actually comes back — or is it mostly incomplete polish/churn?

### Output & Handling
- Output **at most 4 findings**, ordered by impact. If nothing genuinely trips these three questions, output `CLEAN` and list the 1–2 largest things checked and let stand.
- Tag each finding:
  - **`[CUT]`** — obvious dead layer or redundant syntax to delete/collapse in the same spot-fix pass as correctness findings (no re-review loop).
  - **`[ESCALATE]`** — upstream redesign or scope-vs-value call to surface verbatim in 2–3 lines to the human editor when reporting/opening the PR, rather than silently hardening around it.
- Cite exact file paths and symbol names from the diff. Blunt and concise; no generic advice, no praise, no style nits.

---

## Full-Subsystem Audit Mode (On-Demand / Periodic / Pre-Coding)

**Starting premise:** assume this plan or PR has **30–50% too much surface area** and that any architectural change left superseded plumbing behind. Cut surface area and strip every dead layer without losing required behavior.

## Checkpoints

1. **Pre-coding (cheap):** review the 10-line prose flow, code specimen, and any diagram *before* code is written. Every new part must justify why the simpler design before it failed.
2. **Pre-merge & every architectural/refactor round:** read the *entire* outgoing diff **and** every surviving file in the touched subsystem fresh — ignoring sunk cost from earlier turns — on **every** push after an architectural or multi-file refactor round (never skip later rounds).

## Pass 1 — Stale-Plumbing & Surviving-Parts Reassessment

Whenever a change introduces a new invariant or replaces an earlier mechanism:

1. **Name every invariant or mechanism that changed** (old model → new model).
2. **Trace the old mechanism across the whole touched subsystem** — not only lines in the latest commit diff. Find every caller, fallback, defensive guard, obsolete helper, dead branch, column, DTO, route, wrapper, test, and doc that only existed before the new invariant held.
3. **Reassess every surviving part** in the touched area: *under the new architecture, does this part still need to exist?* If it was only load-bearing under the previous design, mark it as a blocking deletion.
4. **Never harden dead plumbing:** if a refactor round added guards or tests around a path the new invariant already makes unreachable or unnecessary, delete the path instead of polishing it.

## Pass 2 — Challenge Every New Piece

For every new module, route, table/column, store, flag, option, or wrapper:

1. **Primitive absorption, registry extension & library ownership:** which existing primitive or central registry/invariant hook already owns this job or category of rule? Extend the owning registry or primitive instead of adding a parallel feature-specific hook or helper. If a new helper in a consumer repo depends solely on an internal library's types or primitives with zero consumer-domain concepts, flag it as blocking to move upstream into that library rather than keeping a consumer copy.
2. **Proportionality & unmaterialized scope:** weigh the surface area of every new subsystem — especially multi-file read-time traversal/parsing/expansion, pause/retry durability layers, or cross-package plumbing — against the original ask. Separate user-requested requirements from agent-inferred corner cases and machinery added to patch earlier review rounds. If a secondary case recomputes at read time a relationship the owning primitive does not materialize, or duplicates an existing backstop or no-op filter with a manual allowlist or state machine, do not approve it merely because it is clean or well-factored: collapse it onto the existing primitive, propose materializing the invariant at the owning layer, or return `REQUEST_CHANGES` to escalate the scope-vs-cost trade-off to the user.
3. **Stage-shift & fresh-eyes rebuild:** knowing everything we know now, if we built this from scratch in one pass, would this piece exist? For any new cross-layer channel, context field, middleware state, or error side-band, test whether the problem it solves is self-inflicted by validating or transforming input too early. If the earlier stage passes a raw or typed representation verbatim so the existing downstream boundary enforces the rule, delete the channel. Never defend a new layer solely by refuting one broken alternative at the same stage.
4. **One concept, one place — no theatrical guards, arbitrary caps, or unused knobs:** collapse any rule enforced at two sites to one structural site. For every new defensive check, error branch, or fallback in the diff, trace its actual callers and downstream consumers: if an earlier dispatch branch already excludes the case, a sibling or downstream guard already rejects the same input, or the check only guards an impossible internal state, cut it instead of keeping belt-and-suspenders throws. Also challenge undocumented arbitrary limits or caps with no cited failure or external constraint, opt-in strictness or compatibility flags that leave the default invariant unenforced, and factory wrappers whose only parameter is a display label or trivial pass-through.
5. **Cutout elimination:** does this add a bypass flag, escape hatch, or special-case mode to paper over a caller mismatch? Delete the cutout and fix the general rule.
6. **Atomic files and functions (`R-2026-11-23-01`).** Block files mixing independent responsibilities and dense functions combining independent stages. A behavior can be essential and still be in the wrong file.
   - Follow each new or relocated decision from its caller to the rule it applies. Compare the closest sibling, including unchanged files. What would change the rule without changing the caller, or the caller without changing the rule?
   - When responsibilities diverge, name the owner, the smallest move and what stays behind. If the diff introduces a new owner, check which parts of its job remain at the old site. Recommend a move or explain the invariant that justifies keeping them apart.
   - Shared types or helpers can serve independent stages. Compare the callers, inputs and results of each stage. Try a split that keeps the shared rule in one place. Keep the stages together if splitting would duplicate that rule, break a guarantee or add only forwarding wrappers. File length alone proves nothing.
7. **Module depth & step-by-step readability:** does each atomic module hide real complexity behind a clean interface, rather than being either a shallow pass-through wrapper or a monolithic grab bag?

## Rules

- **Never rubber-stamp.** Even on a clean diff, list the top 2–3 pieces (new or surviving) you tried to delete and why each survived (or didn't).
- **Show the collapsed shape.** Whenever proposing a deletion or collapse, state in 2–4 lines how the existing primitive or new invariant handles the case without losing any requirement (or state the exact scope-vs-cost trade-off when dropping an unrequested corner case).
- **Cut speculative machinery, not open seams.** Defer unasked-for code and layers, but never pour concrete over a flexible shared/template seam (e.g., locking an extensible string into a rigid enum or tightening a denylist into a restrictive allowlist) in the name of YAGNI.

## Output Format

1. **Verdict:** `APPROVE` or `REQUEST_CHANGES`
2. **Superseded / Stale Parts Audited:** every changed invariant/mechanism traced across the touched subsystem, listing stale files, fallbacks, helpers, branches, routes, or tests to delete (or explicitly confirming none remain).
3. **Proposed Deletions / Collapses:** each with target path/concept, what replaces it, estimated surface reduction, and whether blocking.
4. **Tested & Survived:** for the pieces challenged, justify both the behavior and its location. Name the largest new subsystem or file group in the diff, state whether it serves the original ask or an inferred/review-added corner case, and cite the closest existing sibling, central registry, or upstream library you actually inspected before allowing it to stay. If its source is missing, mark the comparison unverified. When defending a new cross-layer channel or context state, explain why passing the representation to the existing downstream consumer does not work. Identify any independent decision still embedded in the caller. A deleted file alone proves nothing about where its work went.
