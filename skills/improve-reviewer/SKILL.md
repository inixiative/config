---
name: improve-reviewer
description: Diagnose review misses or false alarms from feedback and sessions, polish an existing reviewer, or design a reviewer for an uncovered responsibility. Use when asked to improve how reviews work. Use test-reviewer for evaluation alone.
---

# Improve a reviewer

## Why

A correction after an approval can mean the reviewer missed something, never saw it, or raised it and got ignored.
Adding a warning to every prompt can hide the real failure and make future reviews noisier.

## Choose the starting point

- **Polish an existing reviewer.** Read the full skill, its dispatch instructions and the neighboring mandates. Identify the decision each instruction changes. Look for duplication, conflicting thresholds, vague asks and evidence the reviewer cannot access. For wording alone, skip the history search. Preserve scope, thresholds and evidence requirements. Flag ambiguous behavior separately and leave it undecided.
- **Investigate feedback.** For a reported failure or a lookback, trace what happened below. For an audit alone, stop at diagnosis and recommendations.
- **Consider a new reviewer.** First try the closest existing pass on the hard case. Identify the distinct decision, evidence and scope that no existing pass can own. A new skill can be tested independently before anyone changes the routine review suite.

## Trace the review

1. Set the window, time zone, projects and available sources. Start with human corrections in authorized session histories. Exclude injected tasks and agent handoffs. Follow forks across sessions and count each incident once. Use PRs and commits to verify the timeline.
2. For each candidate, link the original requirement, the revision or working diff actually reviewed, the pass and context it received, its actual response, the later correction and the verified outcome. Mark missing links. A summary saying “all green” cannot establish what a reviewer saw or said.
3. Check the objection against that revision. Was the requirement knowable then? Did a justified safeguard look redundant? Include counterexamples, questions, new preferences and unresolved cases in the accounting. Group confirmed failures by the decision that went wrong across cases.

## Change the smallest thing that explains the evidence

| What happened | Where to look |
| --- | --- |
| Skipped pass, missing inputs, stale revision or narrow rerun | Dispatch, context or rerun scope |
| Accurate finding went unaddressed | Follow-through and verification |
| In-scope miss, false alarm or wrong severity with sufficient evidence | The owning reviewer's decision rule |
| Later requirement or insufficient evidence | Record separately and leave the rule alone |

Before editing, use **test-reviewer** to freeze the baseline, criteria and unseen cases. For a polish, name what must keep working and how to tell the revision is clearer. Prefer deleting or replacing wording. State the failure mechanism, the check to run and what evidence would justify accepting the code. Keep incident details out of the prompt.

Edit the canonical source when authorized (shared skills live in `inixiative/config`, generated copies refresh on sync). Follow `SKILL_AUTHORING.md` in the standards directory. Run the planned **test-reviewer** comparison before claiming improvement. Leave unrelated review passes and product code alone.

## Output Format

Report coverage and gaps, a short evidence trail per case, the cause, the proposed or applied change, and what the replay supports. Keep raw histories private. Where a feedback log exists, link the evidence and results there within the authorized scope without recounting prior incidents.
