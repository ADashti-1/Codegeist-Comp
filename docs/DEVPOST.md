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
- **Live suspect links.** The feature automotive teams pay for in dedicated ALM tools, now native in Jira. When anyone edits the text or ASIL of a hazard, goal, requirement or implementation, a Forge trigger flags every *passed* test downstream as **suspect** (label and explanatory comment), within minutes. Suspect tests stop counting as evidence, so the verdict drops and the gate blocks. A status change never clears the flag: someone records the re-run with its evidence, and SafetyThread keeps who, when, the result and the evidence reference. A CI build counts only if the Teamwork Graph shows it passing *after* the change, and the server checks that itself. No more "the requirement changed after we tested it" surprises at audit.
- **Teamwork Graph evidence.** The panel pulls linked PRs, commits, builds and deployments, flagging "deployed with failed verification". It shows the company goals the work rolls up to, and runs an **independence check**: for ASIL C/D the reviewer must not share a team with the author.
- **Tamper-evident sign-off.** Records the change impact analysis decision as a Jira comment and in an audit trail where every record is sealed with SHA-256 and chained to the one before. It also stores a digest of the thread it approved: if the item or anything upstream changes later, the approval turns **stale** and the gate closes again. Self-approval of ASIL C/D is refused.
- **Safety Case Cockpit (project page).** The **verdict comes first** and depends only on blockers: one open blocker means *Not ready*, whatever the score. The traceability health score is secondary and explains itself (*How is this calculated?* shows ASIL weights, items and points). Also verification coverage, ASIL distribution, a traceability matrix per safety goal, a "next best actions" list, and 13 rules that find gaps such as ASIL downgrades, incomplete ASIL decompositions, untraced hotfixes, failed and suspect verification. **Every finding cites the ISO 26262:2018 part and clause it comes from**, checked against the standard's own tables of contents, so it reads like an assessor's note, not a lint warning.
- **ASIL decomposition.** Decomposed requirements show in ISO notation, e.g. **ASIL A(B)**, and the engine checks the redundant partner completes a valid ISO 26262-9:2018 scheme (for example D = C(D) + A(D)).
- **Release baselines.** Freeze a release's safety case (verdict, calculation, matrix, findings, sign-offs) as a sealed snapshot chained to the previous one, and see what changed since. Where Confluence is on the site, publish a baseline as an auditor-ready page.
- **ASIL C/D release gate.** A workflow validator that blocks Done until the thread is clean and a current, intact, approved impact analysis exists.
- **Safety Assessor Rovo agent**, with an ISO 26262 impact-analysis skill: "Is AEB ready for release 2.3?", "Draft the impact analysis for AEB-14". **The agent drafts; people decide.** Its draft lands in the Sign-off tab for a person to review, edit and sign; no agent action can approve or reject.
- **SafetyThread MCP server**, so coding agents in the IDE can check safety relevance *before* they change code.

SafetyThread **supports ISO 26262 traceability**; it doesn't claim compliance. A tool whose output becomes safety evidence needs tool confidence under ISO 26262-8:2018 clause 11, and the cockpit and every baseline say so.

There's no setup and no admin work. Any engineer can bring an existing work item into the safety case from its panel: choose its lifecycle level, its ASIL (or inherit it) and what it traces to. SafetyThread stores that as ordinary labels (`fusa-*`, `asil-*`) and an issue link, works with any link type and follows chains across projects. Teams that already label their issues need no change at all. One click loads a realistic Autonomous Emergency Braking safety case so anyone can try it in 30 seconds.

## How we built it

- **Forge**, with UI Kit (native rendering) for a `jira:issuePanel` and a `jira:projectPage`, plus a `jira:workflowValidator` and an event-driven `trigger` on `avi:jira:updated:issue` (with `ignoreSelf`, so the app never reacts to its own edits) for suspect links.
- **Runs on Atlassian:** no external servers, no egress. All data stays in Jira, the Teamwork Graph, Forge KVS and (optionally) Confluence on the same site. For safety data, that matters: nothing leaves the customer's Atlassian cloud.
- **Rovo:** a `rovo:agent` whose prompt is a resource file, 6 `action` modules (5 GET, plus 1 CREATE that only saves a draft), and a `rovo:skill` with a SKILL.md procedure for drafting an ISO 26262 impact analysis.
- **MCP:** a `rovo:mcp` module exposing the 5 read actions as tools.
- **Teamwork Graph API** via `requestTeamworkGraph`, using the curated queries `jiraWorkItemDevelopmentArtifacts`, `jiraWorkItemGoals` and `atlassianUserInTeams` with per-object `read:graph:*` scopes. The graph is in Preview, so queries degrade gracefully and the UI explains when data is unavailable.
- **Jira REST v3:** the enhanced `/search/jql` with token pagination, 3-hop cross-project link expansion, bulk issue creation for the demo, comments and labels.
- **Forge KVS** for the sealed audit trails (SHA-256 hash chains over canonical JSON), AI drafts and release baselines; **Confluence REST v2** for optional baseline publishing, offered only when a probe finds Confluence.
- **A pure rules engine** (`domain/model.js`) shared by every surface, so the panel, cockpit, agent, MCP and gate always give the same answer.
- **Quality:** 42 automated tests, including the full suspect-link lifecycle (flag, no double-flag, gate blocks, a status change does not clear, evidence does), tamper detection, stale approvals and decomposition schemes. The integration suite bundles the real backend and runs it against an in-memory Jira, Teamwork Graph and Confluence. Every UI Kit prop is type-checked against `@forge/react` types, and the manifest is validated with Forge's own validator.
- **Scale:** a 1,000-item safety case (50 goals, 200 FSRs, 200 TSRs, 200 code items, 300 tests) is assessed with 12 Jira requests and about 7 ms of server work besides them; the rules engine takes 2 ms. The cockpit footer shows the live load time for each project.

## Challenges we ran into

- **Modelling ISO 26262 without forcing a schema.** Automotive companies each have their own Jira setup. We derive direction from lifecycle level instead of link type, inherit ASIL down the chain, and treat any linked issue as implementation. That makes it work on any project with zero admin setup.
- **Teamwork Graph in Preview.** Missing scopes return empty results rather than errors. We built schema-tolerant query fallbacks and made every graph feature fail soft.
- **Suspect links without false alarms.** Every edit fires an event, but most edits (status, assignee, links, our own labels) say nothing about the requirement. We compare the changelog and only treat the text, ASIL and lifecycle-role labels as material, flag only tests that had actually passed, and never flag twice.
- **Making agents safe in a safety domain.** We removed the agent's ability to record decisions altogether. It drafts the impact-analysis rationale; a person reviews, edits and signs it in the panel. Sign-off identity comes from the platform, never from LLM inputs, and self-approval is blocked.
- **Trust when labels are editable.** Anyone with edit rights can change a label. We answer that with Jira's own change history (every label and link edit, with author and time), rules that catch the dangerous edits (a silent ASIL downgrade is a blocker; a requirement edit makes its tests suspect), and SHA-256 hash chains over every sign-off and re-verification. A sign-off also fingerprints the thread it approved, so a later edit makes it stale instead of silently still "approved".
- **Getting the standard right.** A wrong clause citation does more harm than none, so we checked every reference against the official ISO 26262:2018 tables of contents and cite subclauses where they exist.

## Accomplishments that we're proud of

- A complete product rather than a demo path. Six surfaces (panel, cockpit, gate, live trigger, agent, MCP) share one engine.
- Real domain depth: ASIL inheritance, decomposition schemes in ISO notation, independence of confirmation review, a re-verification plan with evidence, unspecified-functionality detection and sealed release baselines.
- A 30-second "try it" experience for judges and prospects.

## What we learned

The Teamwork Graph is what makes a safety case *trustworthy*. Jira links say what *should* be connected. The graph says what code was actually written, deployed, and by whom, and that is exactly the evidence an assessor needs.

## What's next for SafetyThread

- ISO/SAE 21434 cybersecurity (TARA → cybersecurity goals → CAL) and ASPICE work products, using the same engine.
- A Teamwork Graph connector to push test results from HIL benches and CI into the graph, so re-verification evidence arrives on its own.
- A GSN-style safety argument on top of the release baselines, and a tool qualification kit (tool impact and error detection analysis, plus our test suite as evidence) for ISO 26262-8:2018 clause 11.
- A Marketplace listing.

---

## Explanation of the main technology requirement

SafetyThread is a Forge app (UI Kit + Forge functions + Forge KVS, no egress) that integrates with **Jira** (issue panel, project page, workflow validator, issue-updated trigger, REST v3), **Rovo** (`rovo:agent`, `action`, `rovo:skill`), **Rovo MCP** (`rovo:mcp`), the **Teamwork Graph API** (curated queries via `requestTeamworkGraph`) and, optionally, **Confluence** (REST v2, baseline publishing).
