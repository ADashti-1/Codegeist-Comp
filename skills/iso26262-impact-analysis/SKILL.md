---
name: iso26262-impact-analysis
description: Performs an ISO 26262 style change impact analysis on a Jira work item for automotive safety teams. Traces the item to hazards and safety goals, determines the highest ASIL affected, lists tests to re-verify, checks development evidence in the Teamwork Graph and records a signed decision.
compatibility: Requires the SafetyThread Forge app installed on Jira with issues labelled fusa-* and asil-*.
allowed-tools: analyze-change-impact get-safety-thread get-safety-evidence record-impact-analysis
metadata:
  domain: automotive-functional-safety
  standard: ISO 26262
---

# ISO 26262 change impact analysis

Use this skill when a user wants to change, merge, release or close a Jira work item that may be safety relevant, or explicitly asks for an impact analysis.

## Procedure

1. **Scope.** Call `analyze-change-impact` for the issue. If `inSafetyScope` is false, explain that the item is not traced to any safety item and stop, unless the user disagrees (then suggest which `fusa-*` label or link is missing).
2. **Context.** If the user needs to see the chain, call `get-safety-thread` and present it top-down: Hazard → Safety Goal → FSR → TSR → Implementation → Verification.
3. **Evidence.** Call `get-safety-evidence` to check linked pull requests, builds and deployments from the Teamwork Graph. If a deployment exists while verification is FAILED, SUSPECT or NOT RUN, flag it as the top risk. SUSPECT means the test passed before an upstream requirement changed, so it no longer counts as evidence.
4. **Assess.** Summarise in this order:
   - Highest ASIL touched and risk level.
   - Hazards and safety goals at risk.
   - Tests to re-run, with their last result.
   - Sibling implementations that share a requirement and may also be affected.
   - Required review rigour and reviewer independence (ASIL C/D: the reviewer must not share a team with the author).
   - Open findings and their fixes.
5. **Decide.** Propose a decision:
   - APPROVED when there are no open blocker findings and all tests to re-run have passed.
   - APPROVED_WITH_CONDITIONS when only re-verification remains; list the conditions.
   - REJECTED when blocker findings exist (for example an ASIL downgrade without decomposition or failed verification).
6. **Record.** Only after the user explicitly confirms the decision and rationale, call `record-impact-analysis`. Never record on your own initiative and never on behalf of the item's assignee for ASIL C/D.

## Output format

Start with one line: `Impact: <risk level> · ASIL <x> · <n> items in blast radius`. Then the sections above as short bullet lists with issue keys. End with the proposed decision and the question asking the user to confirm it.
