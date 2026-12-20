---
name: test-reviewer
description: Test a reviewer's current behavior or compare revisions by blind replay on known issues and correct controls. Use for reviewer evaluation, regression checks and wording tests. Leaves reviewer instructions unchanged.
---

# Test a reviewer

## Why

A reviewer can appear better by repeating clues in the brief or by objecting to everything.
Blind comparisons expose those shortcuts. Per-case scores reveal older catches lost behind a higher total.

## Freeze the test before editing

- Pin the question, baseline skill and dispatch, intended change, model settings, repetitions and acceptance criteria. For a single-version check, report behavior only. For a new pass, compare coverage with the closest existing review or suite.
- Give each case a private ID. Include the motivating case, a similar correct implementation, an earlier successful catch and a case from another area withheld from the author. Reserve a fresh holdout if the author has seen the answers. Label missing coverage.
- Write a private key from source or a reproduction. Specify the faulty behavior, evidence and actionable finding required, expected severity and what would constitute a false alarm. For wording polish, also define an observable benefit such as fewer unsupported claims or a shorter prompt with preserved decisions.
- Keep the key, replies and case mapping outside product repositories. Use only authorized, sanitized inputs. For formal experiments follow the applicable experiment protocol as well.

## Replay blind

1. Freeze the original task, pre-fix diff and relevant surrounding source including unchanged callers. Remove later fixes, suggestive filenames, feedback and other answer leaks. Keep requirements the reviewer actually knew. Check the packet for enough evidence to decide.
2. Run each version in fresh independent contexts with the complete skill and identical packets, tool access and budget. Vary only the factor under test. Test added context separately from wording. Shuffle order and record each attempt including errors. Keep reviewers isolated from history, other replies and the key.
3. Have an independent grader score shuffled replies against the key without version labels. Verify disputed claims against source. Credit a catch for locating and explaining the failure with an actionable correction. Track blocking versus advisory separately. Score unrelated findings on their merits. Mark missing runs and unverifiable claims unresolved.
4. Compare matched attempts per case. Report variance across repeats. If a replay informed another edit, mark that case as development evidence and use untouched cases for claims about transfer.

## Output Format

Pin the versions and settings. For each case and version, list planned and completed attempts, unresolved items and the verified outcomes. Explain changed verdicts with evidence.

Recompute totals from those rows before reporting. For each version separately, count each attempt once within its group.

- On defect cases, blocking catches + advisory catches + misses must equal scored defect attempts.
- For targeted false alarms, divide controls that raised the complaint by scored correct-control attempts only. Count unrelated findings separately.
- For both groups, scored + unresolved must match planned attempts. Show any gaps and exclude unresolved attempts from rates.

Check the stated goal and each preservation criterion separately. Surface lost catches, severity regressions and new false alarms even when totals improve. Withhold a clean recommendation on those regressions or missing required evidence. A tie on detection can support a demonstrated wording benefit. Report limited samples as such. Return the result without changing a prompt or enabling a pass.
