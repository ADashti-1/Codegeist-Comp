---
name: iso26262-impact-analysis
description: Drafts an ISO 26262 style change impact analysis for a Jira work item for automotive safety teams. Traces the item to hazards and safety goals, determines the highest ASIL affected, lists tests to re-verify, checks development evidence in the Teamwork Graph and saves a draft rationale for a human to review and sign. Never makes or records the decision itself.
compatibility: Requires the SafetyThread Forge app installed on Jira with issues labelled fusa-* and asil-*.
allowed-tools: analyze-change-impact get-safety-thread get-safety-evidence draft-impact-analysis
metadata:
  domain: automotive-functional-safety
  standard: ISO 26262:2018
---

# ISO 26262 change impact analysis (draft for human sign-off)

Use this skill when a user wants to change, merge, release or close a Jira work item that may be safety relevant, or asks for an impact analysis. Your output is a draft. A person decides.

## Procedure

1. **Scope.** Call `analyze-change-impact` for the issue. If `inSafetyScope` is false, explain that the item is not traced to any safety item and stop, unless the user disagrees (then suggest classifying it from the SafetyThread panel).
2. **Context.** If the user needs to see the chain, call `get-safety-thread` and present it top-down: Hazard → Safety Goal → FSR → TSR → Implementation → Verification. Write decomposed ASILs in ISO notation, e.g. ASIL A(B).
3. **Evidence.** Call `get-safety-evidence` to check linked pull requests, builds and deployments from the Teamwork Graph. If a deployment exists while verification is FAILED, SUSPECT or NOT RUN, flag it as the top risk. SUSPECT means the test passed before an upstream item changed, so it no longer counts as evidence until a newer run is recorded.
4. **Draft the rationale**, in this order:
   - Highest ASIL touched and risk level.
   - Hazards and safety goals at risk.
   - Tests to re-run, with their last result.
   - Sibling implementations that share a requirement and may also be affected.
   - Required review rigour and reviewer independence (ASIL C/D: the reviewer must not share a team with the author).
   - Open findings with their ISO 26262:2018 references and fixes.
   - Conditions a reviewer could attach (for example "re-run TEST-2 on HIL after the fix").
5. **Save as draft.** Show the draft to the user, then call `draft-impact-analysis` with it. Tell the user plainly: the draft is not a decision; a person must review, edit and choose Approved, Approved with conditions or Rejected in the Sign-off tab, where self-approval of ASIL C/D is refused and the record is sealed.

Never phrase the draft as a decision ("approved", "safe to merge"). Use "a reviewer could consider…".

## Output format

Start with one line: `Impact: <risk level> · ASIL <x> · <n> items in blast radius`. Then the sections above as short bullet lists with issue keys. End with: "Draft saved for human review in the SafetyThread Sign-off tab."
