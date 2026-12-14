# Devpost submission: SafetyThread

> Copy each section into the matching Devpost field. Replace every `<…>` placeholder.

**Project name:** SafetyThread

**Tagline (under 200 characters):** The ISO 26262 safety thread for automotive teams in Jira. Know what every change puts at risk, what to re-test, and whether you can ship, before it becomes a recall.

**Category:** Apps for Specialized Industries (Automotive)

**Bonus prizes entered:**
- Best Agents (Rovo / assignable agents): `rovo:agent` *Safety Assessor* with 6 `action` modules and a reusable `rovo:skill` (iso26262-impact-analysis) that other agents can use
- Best app with Atlassian MCP: `rovo:mcp` *SafetyThread MCP* exposing 5 tools
- Best apps with Teamwork Graph integration: consumes the Teamwork Graph API (development artifacts, goals and team membership) for evidence and reviewer independence

**Installation link:** `<paste the Developer Console distribution link>`
**Demo video:** `<YouTube URL>`
**Source code:** `<repo URL>`

---

## Inspiration

Safety-critical car software is governed by ISO 26262, which demands an unbroken, auditable thread from every hazard to the code and tests that make the car safe. Automotive teams now plan and build that software in Jira, yet the safety thread still lives in spreadsheets and separate ALM tools.

So the most dangerous question in automotive engineering, *"what does this change put at risk?"*, gets answered from memory at merge time and reconstructed by hand at audit time. We wanted Jira itself to know the answer.

## What it does

SafetyThread turns ordinary Jira issues, labels and links into a living ISO 26262 safety case:

- **Issue panel.** Every issue shows its place in the V-model (Hazard → Safety Goal → FSR → TSR → Implementation → Verification) and its ASIL, inherited automatically. It shows the **blast radius** of changing it, the hazards and safety goals at risk, and the **exact tests to re-run** with their last result. It flags sibling items that share a requirement, and lists findings with concrete fixes.
- **Live suspect links.** The feature automotive teams pay for in dedicated ALM tools, now native in Jira. When anyone edits the text or ASIL of a hazard, goal, requirement or implementation, a Forge trigger flags every *passed* test downstream as **suspect** (label and explanatory comment), within minutes. Suspect tests stop counting as evidence, so readiness drops and the gate blocks. Moving the test to Done again clears the flag automatically. No more "the requirement changed after we tested it" surprises at audit.
- **Teamwork Graph evidence.** The panel pulls linked PRs, commits, builds and deployments, flagging "deployed with failed verification". It shows the company goals the work rolls up to, and runs an **independence check**: for ASIL C/D the reviewer must not share a team with the author.
- **Sign-off.** Records a change impact analysis decision as an audit trail and a Jira comment. Self-approval of ASIL C/D is refused.
- **Safety Case Cockpit (project page).** A readiness score and verdict per project or fix version, verification coverage, ASIL distribution, a traceability matrix per safety goal, a "next best actions" list, and 12 rules that find gaps such as ASIL downgrades without decomposition, untraced hotfixes, failed and suspect verification. **Every finding cites the ISO 26262 part and clause it comes from**, so it reads like an assessor's note, not a lint warning.
- **ASIL C/D release gate.** A workflow validator that blocks Done until the thread is clean and an approved impact analysis exists.
- **Safety Assessor Rovo agent**, with an ISO 26262 impact-analysis skill: "Is AEB ready for release 2.3?", "What does changing AEB-14 affect?"
- **SafetyThread MCP server**, so coding agents in the IDE can check safety relevance *before* they change code.

There's no setup and no admin work. Any engineer can bring an existing work item into the safety case from its panel: choose its lifecycle level, its ASIL (or inherit it) and what it traces to. SafetyThread stores that as ordinary labels (`fusa-*`, `asil-*`) and an issue link, works with any link type and follows chains across projects. Teams that already label their issues need no change at all. One click loads a realistic Autonomous Emergency Braking safety case so anyone can try it in 30 seconds.

## How we built it

- **Forge**, with UI Kit (native rendering) for a `jira:issuePanel` and a `jira:projectPage`, plus a `jira:workflowValidator` and an event-driven `trigger` on `avi:jira:updated:issue` (with `ignoreSelf`, so the app never reacts to its own edits) for suspect links.
- **Runs on Atlassian:** no external servers, no egress. All data stays in Jira, the Teamwork Graph and Forge KVS; Forge reports the deployed version as eligible for the Runs on Atlassian program. For a safety case, that is a compliance feature, not a detail.
- **Rovo:** a `rovo:agent` whose prompt is a resource file, 6 `action` modules (5 GET plus 1 CREATE with confirmation), and a `rovo:skill` with a SKILL.md procedure for ISO 26262 impact analysis.
- **MCP:** a `rovo:mcp` module exposing the 5 read actions as tools.
- **Teamwork Graph API** via `requestTeamworkGraph`, using the curated queries `jiraWorkItemDevelopmentArtifacts`, `jiraWorkItemGoals` and `atlassianUserInTeams` with per-object `read:graph:*` scopes. The graph is in Preview, so queries degrade gracefully and the UI explains when data is unavailable.
- **Jira REST v3:** the enhanced `/search/jql` with token pagination, 3-hop cross-project link expansion, bulk issue creation for the demo, comments and labels.
- **Forge KVS** for the impact-analysis audit trail.
- **A pure rules engine** (`domain/model.js`) shared by every surface, so the panel, cockpit, agent, MCP and gate always give the same answer.
- **Quality:** 29 automated tests, including the full suspect-link lifecycle (flag, no double-flag, gate blocks, re-run clears). The integration suite bundles the real backend and runs it against an in-memory Jira and Teamwork Graph. Every UI Kit prop is type-checked against `@forge/react` types, and the manifest is validated with Forge's own validator.

## Challenges we ran into

- **Modelling ISO 26262 without forcing a schema.** Automotive companies each have their own Jira setup. We derive direction from lifecycle level instead of link type, inherit ASIL down the chain, and treat any linked issue as implementation. That makes it work on any project with zero admin setup.
- **Teamwork Graph in Preview.** Missing scopes return empty results rather than errors. We built schema-tolerant query fallbacks and made every graph feature fail soft.
- **Suspect links without false alarms.** Every edit fires an event, but most edits (status, assignee, links, our own labels) say nothing about the requirement. We compare the changelog and only treat the text, ASIL and lifecycle-role labels as material, flag only tests that had actually passed, and never flag twice.
- **Making agents safe in a safety domain.** Sign-off identity comes from the platform, never from LLM inputs. CREATE actions require explicit confirmation, and self-approval is blocked.

## Accomplishments that we're proud of

- A complete product rather than a demo path. Six surfaces (panel, cockpit, gate, live trigger, agent, MCP) share one engine.
- Real domain depth: ASIL inheritance, decomposition, independence of confirmation review, a re-verification plan and unspecified-functionality detection.
- A 30-second "try it" experience for judges and prospects.

## What we learned

The Teamwork Graph is what makes a safety case *trustworthy*. Jira links say what *should* be connected. The graph says what code was actually written, deployed, and by whom, and that is exactly the evidence an assessor needs.

## What's next for SafetyThread

- ISO/SAE 21434 cybersecurity (TARA → cybersecurity goals → CAL) and ASPICE work products, using the same engine.
- A Teamwork Graph connector to push test results from HIL benches and CI into the graph.
- Confluence safety-case export (GSN-style argument) and a Marketplace listing.

---

## Explanation of the main technology requirement

SafetyThread is a Forge app (UI Kit + Forge functions + Forge KVS, Runs on Atlassian eligible) that integrates with **Jira** (issue panel, project page, workflow validator, issue-updated trigger, REST v3), **Rovo** (`rovo:agent`, `action`, `rovo:skill`), **Rovo MCP** (`rovo:mcp`) and the **Teamwork Graph API** (curated queries via `requestTeamworkGraph`).
