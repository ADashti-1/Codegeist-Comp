# SafetyThread: judge testing guide (about 5 minutes)

## 1. Install
1. Open the installation link from the Devpost submission and install **SafetyThread** on your Jira Cloud site.
2. Accept the requested permissions. The Teamwork Graph read scopes power the *Evidence* tab.

## 2. Load the demo safety case (30 seconds)
1. Open any Jira project you can create issues in. A new empty project is ideal.
2. In the project sidebar, open **SafetyThread Cockpit**. (In some layouts it is under *Apps*.)
3. Click **Load AEB demo safety case**. SafetyThread creates 19 linked issues: an Autonomous Emergency Braking safety case with hazards, ASIL B and D safety goals, requirements, implementation and HIL/vehicle tests. Realistic defects are seeded on purpose.

## 3. Explore the cockpit
The cockpit has six tabs: Overview, Traceability, Findings, Baselines, AI Assessor and Rules.
- **Overview:** the **verdict** comes first: *Not ready*, because blocking findings are open. The verdict depends only on blockers, never on the score.
- **Traceability health** is the secondary score. Click **How is this calculated?** to see every point: ASIL weights, items per ASIL, points earned and the blocker penalty.
- **Next best actions** lists the three root causes to fix first; **See all findings** opens the Findings tab.
- **Traceability:** the ASIL D goal "Avoid unintended AEB deceleration" is only partly verified because a HIL test failed.
- **Findings** lists every rule violation with a concrete fix and the ISO 26262:2018 part and clause it comes from. The severity buttons show only blockers or only majors. Try to spot:
  - `ASIL-001`: an ASIL A requirement under an ASIL B goal with no decomposition declared.
  - `HAZ-001`: the Lane Keep Assist hazard with no safety goal.
  - `IMPL-001`: an untraced hotfix ("suppress AEB below 10 km/h").
  - `VER-002`: the failed ramp-limiter test.
- Type a fix version name into the field at the top and click **Assess** to scope every tab to a release.
- **Baselines:** type a name (e.g. "AEB 2.3 RC1") and click **Freeze baseline**. Click **Verify & view**: SafetyThread re-computes the SHA-256 seal and confirms the snapshot is unchanged. After you fix or break something, the *Since then* column shows the difference. On a site with Confluence, **Publish to Confluence** turns a baseline into a page (this needs SafetyThread installed for Confluence on the same site too; the installation link offers both).
- **AI Assessor:** what the Rovo agent can do, what to ask it, and the guardrail: it drafts, people decide.
- **Rules:** all 13 rules with severity and ISO 26262 clause, the labels SafetyThread reads, and how to add the release gate.
- The footer shows how long the assessment took on your site, and the tool-qualification note (ISO 26262-8:2018 clause 11).

## 4. Change impact on an issue
1. Open the issue **"Brake ECU firmware: deceleration ramp limiter (v2.3)"**. The success message on the cockpit names its key.
2. In the **SafetyThread** panel, the **Impact** tab shows a HIGH-risk ASIL D change. It names the hazard and safety goal at risk, the re-verification plan with the **FAILED** HIL test, and the required independent review.
3. The **Thread** tab shows the full V-model chain, Hazard → Goal → FSR → TSR → Implementation → Test.
4. The **Evidence** tab shows live **Teamwork Graph** context: PRs, commits and deployments linked to the issue, linked goals, and whether you are independent of the assignee. On a fresh site with no connected repos it explains that no code is linked yet; that is the expected result.
5. In the **Sign-off** tab, record *Approved with conditions* with a rationale. A comment and the label `fusa-impact-assessed` are added, and the audit trail shows the record with its seal and **Audit trail intact**.
6. Now edit the summary of the requirement above it, "[FSR] Limit deceleration ramp when radar and camera disagree", and come back to the ramp-limiter issue: the approval is marked **stale**, because the thread it approved has changed, and the release gate would block again.

## 5. Live suspect links (1 minute)
1. Open the requirement **"[FSR] Confirm radar targets with camera before AEB braking > 0.3 g"** and edit its summary (e.g. change 0.3 g to 0.25 g).
2. Within a few minutes (Forge delivers events within about 3), open **"[TEST] HIL: ghost-target rejection with radar-only detections"**. It now has the `fusa-suspect` label, a SafetyThread comment explaining which change invalidated it, and a yellow **Suspect verification** banner in the panel.
3. The cockpit now counts 1 suspect test and a new `VER-004` blocker (ISO 26262-8:2018, clause 8).
4. Move the test to *In Progress* and back to *Done*. The flag **stays**: a status change is not evidence, and a comment explains what is needed.
5. In the test's panel, under **Record the re-run**, choose *Passed*, enter evidence such as "HIL run 42 report", and click **Record re-run**. The flag clears, and the **Re-verification history** shows who re-ran it, when, with what evidence and after which change, sealed like the sign-offs. If a passing CI build newer than the change is linked to the test, the panel offers it as evidence instead.

## 6. Your own data, no demo (2 minutes)
The demo is a shortcut, not a requirement. Everything works on ordinary work items:
1. Create two plain work items in any project, e.g. "Steering must not apply unintended torque" and "Limit Lane Keep Assist torque to 3 Nm".
2. Open the first, choose **SafetyThread** from its app actions. It says *Not part of a safety thread yet* and offers a form: choose **Safety goal** and **ASIL C**, then **Apply**.
3. Open the second: choose **Functional safety requirement**, leave ASIL on *Inherit*, and in **Traces to** pick the goal. Apply.
4. The panel now shows the requirement inheriting **ASIL C**, its goal at risk, and a finding that it has no technical requirement or test yet, each with a fix and an ISO clause. The cockpit for that project shows the same thread.
5. The classification is stored as ordinary Jira labels and an issue link, so JQL, boards and the Rovo agent all see it. Use **Thread → Reclassify or add a trace** to keep building the chain.
6. **ASIL decomposition:** on the demo requirement "[FSR] Deliver brake request to the brake ECU within 150 ms" (ASIL A under an ASIL B goal), open **Thread → Reclassify**, keep *Functional safety requirement* and *ASIL A*, and tick **This is an ASIL decomposition**. It now reads **ASIL A(B)**, and `ASIL-001` becomes `ASIL-002`: the decomposition has no redundant partner, and the fix names the partner needed (ASIL A(B)) and asks for a dependent failure analysis.

## 7. Ask the Rovo agent
This needs Rovo on your site (Standard plan or above, or a Forge demo site; Free-plan sites have no Rovo chat). Open Rovo chat, pick **Safety Assessor**, and try:
- "What is the safety impact of changing <ramp limiter issue key>?"
- "Is <project key> ready for the next safety release?"
- "Which ASIL D findings are open in <project key>?"
- "Draft the impact analysis for <ramp limiter issue key>." The agent writes the rationale and saves it as a **draft**. Open the issue's **Sign-off** tab: the draft is there with *Use draft as rationale*, but the decision and signature are yours. Ask the agent to "approve it" and it will explain that it can't: AI never approves safety decisions.

## 8. Optional: the release gate
Project settings → Workflows → edit the transition into *Done* → **Add validator** → **SafetyThread ASIL C/D release gate**. Moving an ASIL C/D implementation to Done is now blocked until a current (not stale), intact, approved impact analysis exists and no blocking findings remain.

## 9. Optional: MCP
The app exposes **SafetyThread MCP** (`rovo:mcp`) with 5 read-only tools: analyze-change-impact, get-safety-thread, find-traceability-gaps, assess-release-readiness and get-safety-evidence. Once an admin enables Forge MCP exposure for the site, any MCP client (IDE agent, Claude, etc.) can query the safety case before writing code.
