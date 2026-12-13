# SafetyThread: judge testing guide (about 5 minutes)

## 1. Install
1. Open the installation link from the Devpost submission and install **SafetyThread** on your Jira Cloud site.
2. Accept the requested permissions. The Teamwork Graph read scopes power the *Evidence* tab.

## 2. Load the demo safety case (30 seconds)
1. Open any Jira project you can create issues in. A new empty project is ideal.
2. In the project sidebar, open **SafetyThread Cockpit**. (In some layouts it is under *Apps*.)
3. Click **Load AEB demo safety case**. SafetyThread creates 19 linked issues: an Autonomous Emergency Braking safety case with hazards, ASIL B and D safety goals, requirements, implementation and HIL/vehicle tests. Realistic defects are seeded on purpose.

## 3. Explore the cockpit
- The **readiness score** shows the verdict *Not ready*, with the blocking findings counted.
- In the **Traceability matrix**, the ASIL D goal "Avoid unintended AEB deceleration" is only partly verified because a HIL test failed.
- **Findings** lists every rule violation with a concrete fix. Try to spot:
  - `ASIL-001`: an ASIL A requirement under an ASIL B goal with no decomposition declared.
  - `HAZ-001`: the Lane Keep Assist hazard with no safety goal.
  - `IMPL-001`: an untraced hotfix ("suppress AEB below 10 km/h").
  - `VER-002`: the failed ramp-limiter test.
- Type a fix version name into the filter to scope the assessment to a release.

## 4. Change impact on an issue
1. Open the issue **"Brake ECU firmware: deceleration ramp limiter (v2.3)"**. The success message on the cockpit names its key.
2. In the **SafetyThread** panel, the **Impact** tab shows a HIGH-risk ASIL D change. It names the hazard and safety goal at risk, the re-verification plan with the **FAILED** HIL test, and the required independent review.
3. The **Thread** tab shows the full V-model chain, Hazard → Goal → FSR → TSR → Implementation → Test.
4. The **Evidence** tab shows live **Teamwork Graph** context: PRs, commits and deployments linked to the issue, linked goals, and whether you are independent of the assignee. On a fresh site with no connected repos it explains that no code is linked yet; that is the expected result.
5. In the **Sign-off** tab, record *Approved with conditions* with a rationale. A comment and the label `fusa-impact-assessed` are added, and the audit trail updates.

## 5. Ask the Rovo agent
Open Rovo chat, pick **Safety Assessor**, and try:
- "What is the safety impact of changing <ramp limiter issue key>?"
- "Is <project key> ready for the next safety release?"
- "Which ASIL D findings are open in <project key>?"
- "Record an impact analysis on <key>: approved with conditions, re-run the HIL test after the fix." The agent asks you to confirm before it records anything.

## 6. Optional: the release gate
Project settings → Workflows → edit the transition into *Done* → **Add validator** → **SafetyThread ASIL C/D release gate**. Moving an ASIL C/D implementation to Done is now blocked until an approved impact analysis exists and no blocking findings remain.

## 7. Optional: MCP
The app exposes **SafetyThread MCP** (`rovo:mcp`) with 5 read-only tools: analyze-change-impact, get-safety-thread, find-traceability-gaps, assess-release-readiness and get-safety-evidence. Once an admin enables Forge MCP exposure for the site, any MCP client (IDE agent, Claude, etc.) can query the safety case before writing code.
