---
name: dont-be-lazy
description: Anti-skimming and deep-reading discipline for any research, writing, summarization, planning, or audit across inixiative. Use whenever gathering context across repositories, explaining what shipped, auditing a system, or drafting technical prose — because our codebase is dense and skimming misses architectural invariants and introduces silent falsehoods.
---

# Don't Be Lazy (Deep Reading & Source Verification)

Our codebase is dense. A single PR or low-level library bump often carries a hard-won architectural invariant, a query reduction, a subtle SQL three-valued logic fix, or a security boundary redesign. You will not find the real story by skimming.

## Five recurring failure modes

1. **Sampling only headline apps and skipping lower-level libraries.** Checking only apps misses major changes shipped underneath in `@inixiative/*` primitives and agentic packages.
2. **Reading commit titles or READMEs instead of `src/`, `test/`, and diffs.** One-line subjects hide the real mechanism, and trusting summaries or memory instead of source and tests creates confident falsehoods.
3. **Ignoring standing decisions and in-flight work.** Checking only `git log` misses active refactors, rulings, and known follow-ups in `rulings/`, `COORDINATION.md`, `TRACKING.md`, and `FEEDBACK-LOG.md`.
4. **Stopping at the first plausible example.** Latching onto the first readable PR or file leaves bigger wins or deeper root causes unexamined.
5. **Listing changelog bullets instead of tracing cause and effect.** Explain *what broke before → how the new mechanism works → what becomes possible now*.

## Protocol

1. **Sweep bottom to top across every relevant repo and dependency.** Do not hand-pick a few repos from memory; check the lower-level libraries and sibling packages that feed the system you are inspecting.
2. **Read commit bodies, `src/`, and `test/` — never stop at subjects.** Verify every export, signature, error behavior, and edge case in code or a passing test before citing it.
3. **Check operational and decision history.** Inspect `rulings/`, `COORDINATION.md`, and `TRACKING.md` (when working in the workspace) so you do not contradict standing rulings or describe an API being replaced.
4. **Weigh architectural impact, not just surface churn.** For each major finding, ask what concrete failure mode, cost, race condition, or boundary hole it eliminates — and promote structural wins over cosmetic changes.
5. **State what you did not verify.** Never fill gaps from memory; explicitly mark uninspected paths or unrun checks as unverified.
