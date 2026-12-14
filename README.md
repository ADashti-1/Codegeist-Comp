# SafetyThread

**ISO 26262 functional-safety traceability, change impact analysis and release readiness for automotive software teams, inside Jira.**

Codegeist 2026 · Category: **Apps for Specialized Industries (Automotive)** · Bonus: **Best Agents (Rovo)** · **Best app with Atlassian MCP** · **Best apps with Teamwork Graph integration**

---

## The problem

A modern car runs on an often-cited ~100 million lines of code. Braking, steering and driver-assistance software is governed by **ISO 26262**, the functional-safety standard. It requires an unbroken, auditable *thread* from each hazard, through safety goals (rated ASIL A–D) and requirements, to the code that implements them and the tests that verify them. When anything changes, ISO 26262 requires a **change impact analysis** before release.

Today that thread lives in spreadsheets and heavyweight ALM tools, while the actual work happens in Jira. The result:

- Engineers change ASIL D brake code without knowing which safety goal it protects.
- Safety managers spend weeks before every audit or homologation rebuilding trace matrices by hand.
- Failed or missing verification is discovered at assessment time, not at merge time.
- Software is an increasingly common root cause of vehicle recalls, and a single recall can cost millions.

## What SafetyThread does

SafetyThread turns ordinary Jira issues and links into a living ISO 26262 safety case. It needs no admin setup, custom fields or new issue types: just labels and links your team already uses.

| Surface | What it gives you |
|---|---|
| **Issue panel: SafetyThread** | For any issue: its lifecycle level and ASIL (explicit, inherited, or decomposed in ISO notation such as **ASIL A(B)**), the **blast radius** of changing it, the hazards and safety goals at risk, the exact **tests to re-run** with their last result, sibling items that share a requirement, and findings with concrete fixes. It also shows **Teamwork Graph evidence** (PRs, commits, builds, deployments, goals) and an **independence check** (is the reviewer in the author's team?). A **sign-off** tab records the change impact analysis in a tamper-evident audit trail (SHA-256 hash chain plus Jira comment). For tests, a **Re-verify** card records re-runs with their evidence. |
| **Project page: SafetyThread Cockpit** | Six tabs, all scoped by one fix-version field. **Overview:** the **verdict first** (Ready, Conditional, Not ready), set only by open findings: any blocker means Not ready. A secondary **traceability health** score that explains itself point by point, verification coverage, test results, next best actions, ASIL distribution and V-model coverage. **Traceability:** a matrix per safety goal. **Findings:** every finding, ranked by severity and ASIL, with a severity filter. **Baselines:** freeze and seal the safety case per release (optionally published to Confluence). **AI Assessor:** what the Rovo agent can do, and that it drafts but never decides. **Rules:** all 13 rules with their ISO 26262 clause, the labels SafetyThread reads and the release gate. One click loads a realistic demo safety case. |
| **Trigger: live suspect links** | When the text or ASIL of a hazard, goal, requirement or implementation changes, every passed test downstream is labelled `fusa-suspect` with a comment explaining why, and stops counting as evidence. A status change does not clear it: someone must record the re-run with evidence newer than the change (see below). Housekeeping edits (status, assignee, links) are ignored, and the app ignores its own edits (`ignoreSelf`). |
| **Workflow validator: ASIL C/D release gate** | Blocks moving ASIL C/D items to Done while blocking findings exist, no approved impact analysis is recorded, the approval is stale, or the audit trail fails its integrity check. |
| **Rovo agent: Safety Assessor** | Chat with your safety case: "What's the safety impact of changing AEB-14?", "Is AEB ready for release 2.3?", "Draft the impact analysis for AEB-14". Backed by 6 actions and an ISO 26262 impact-analysis **skill**. The agent **drafts**; a person **decides**: no action can approve or reject. |
| **MCP server: SafetyThread MCP** | The same 5 read tools are exposed through `rovo:mcp`, so IDE agents and other MCP clients can ask "is this change safety relevant?" before they write code. |

### Built for a safety assessor's scrutiny

- **Supports, never certifies.** SafetyThread supports ISO 26262 traceability and change management; it does not claim compliance. If its output is used as safety-case evidence, confidence in the tool has to be established under **ISO 26262-8:2018 clause 11** (confidence in the use of software tools). The cockpit and every baseline say so.
- **Verified references.** Every finding cites the ISO 26262:2018 part and clause it comes from. Each reference was checked against the official tables of contents of Parts 3, 4, 8 and 9.
- **Explainable verdict.** The verdict depends on blockers, never on the score. The health score is shown with its full calculation: ASIL weights, items per ASIL, points earned, and the blocker penalty.
- **ASIL decomposition** (ISO 26262-9:2018 clause 5). A decomposed requirement is shown as e.g. ASIL A(B). Rule `ASIL-002` checks that a redundant partner under the same parent completes a valid scheme (B = A(B)+A(B) or B(B)+QM(B); C = B(C)+A(C) or C(C)+QM(C); D = C(D)+A(D), B(D)+B(D) or D(D)+QM(D)) and asks for a dependent failure analysis (clause 7).
- **Evidence-based re-verification.** A suspect test is cleared only by a recorded re-run: result, evidence reference, notes, who and when (identity from the platform). A CI build qualifies only if the Teamwork Graph shows it passing and **newer than the change**; the server re-checks it rather than trusting the browser. A failed re-run turns the flag into `test-failed`.
- **"Labels can be edited by anyone."** True, and that's covered three ways. Jira's own change history records every label and link edit with author and time. Rule `ASIL-001` catches a silent ASIL downgrade, and the suspect-link trigger catches edits to requirement text. And sign-offs and re-verifications are **sealed**: each record's SHA-256 covers its content and the previous record's hash, so editing or deleting a record breaks the chain, and the panel and gate show it. A sign-off also stores a digest of the thread it approved, so if the item or anything above it changes afterwards, the approval is marked **stale** and the gate closes again.
- **AI never approves safety decisions.** The Rovo agent can draft the impact-analysis rationale. It is saved as a draft that a person reviews, edits and signs in the panel, where self-approval of ASIL C/D is refused. The record notes when an AI draft was used.

### Labelling convention

| Label | Meaning |
|---|---|
| `fusa-hazard` | Hazard from the HARA |
| `fusa-safety-goal` | Safety goal |
| `fusa-fsr` / `fusa-tsr` | Functional / technical safety requirement |
| `fusa-test` | Verification (test case) |
| `fusa-impl` | Implementation, set explicitly (optional: any issue linked to a safety item counts as implementation) |
| `asil-qm`, `asil-a` … `asil-d` | ASIL. Unlabelled items inherit the highest ASIL of what they refine. |
| `asil-decomposed` | Declares a deliberate ASIL decomposition (ISO 26262-9:2018 clause 5); valid only with a partner that completes a scheme (rule `ASIL-002`) |
| `test-failed` | Verification executed and failed |
| `fusa-suspect` | Set automatically: the test passed before something upstream changed, so it must be re-run |

Any Jira link type connects the chain. Direction comes from the lifecycle level, so teams don't need to agree on link semantics. Chains are followed **across projects**: for example, systems requirements in one project and software in another.

### Rules engine

| Rule | Severity | Finding | ISO 26262:2018 reference |
|---|---|---|---|
| HAZ-001 | blocker | Hazard has no safety goal | Part 3, 6.4.4 (determination of safety goals) |
| SG-001 | blocker | Safety goal has no ASIL | Part 3, 6.4.3–6.4.4 (classification of hazardous events; ASIL of the safety goal) |
| SG-002 | blocker | Safety goal not refined into an FSR | Part 3, 7.4.2 (derivation of functional safety requirements) |
| FSR-001 | blocker (ASIL C/D) / major | FSR not refined into a TSR or implementation | Part 4, 6.4.1 (specification of the technical safety requirements) |
| TSR-001 | blocker (C/D) / major | TSR has no implementing work item | Part 8, 6.4.3 (management of safety requirements: traceability) |
| VER-001 | blocker (C/D) / major | Requirement has no verification | Part 8, clause 9 (verification) |
| VER-002 | blocker | Linked verification failed | Part 8, 9.4.3 (verification execution and evaluation) |
| VER-003 | major | ASIL C/D requirement with no passed test yet | Part 8, 9.4.3 |
| VER-004 | blocker (C/D) / major | Verification is suspect: passed before an upstream change | Part 8, clause 8 (change management) |
| ASIL-001 | blocker | ASIL downgrade without declared decomposition | Part 9, clause 5 (requirements decomposition with respect to ASIL tailoring) |
| ASIL-002 | blocker | Declared decomposition with no redundant partner completing a valid scheme | Part 9, clause 5 (schemes); clause 7 (analysis of dependent failures) |
| IMPL-001 | major | Implementation not traced to any requirement (unspecified functionality) | Part 8, 6.4.3 |
| IMPL-002 | major | ASIL C/D implementation done but verification not passed | Part 8, 9.4.3 |

The review-rigour policy (D/C: independent, cross-team review; B/A: peer review; QM: standard) is SafetyThread's own configurable policy. It mirrors the intent of ISO 26262 confirmation measures and does not reproduce the standard's tables.

### Traceability health score

The verdict never depends on this number. Each hazard, goal, requirement and implementation item carries its ASIL weight (QM or no ASIL 0.5, A 1, B 2, C 3, D 4). An item with no findings earns its full weight, an item with only non-blocking findings earns half, and an item with a blocker earns nothing. Health = earned ÷ possible weight, minus 3 points per open blocker (capped at 30). The cockpit's *How is this calculated?* shows the table behind every score.

## Architecture

```
Jira issue panel ─┐                      ┌─ Jira REST v3 (enhanced JQL search, links, comments, bulk create)
Project page ─────┤  resolvers           │
Workflow gate ────┼─► services/safety ───┼─ Teamwork Graph API (dev artifacts, goals, team membership)
Rovo agent ───────┤  (one code path)     ├─ Forge KVS (sealed audit trails, AI drafts, suspect reasons, baselines)
MCP clients ──────┤  actions             │
Issue-updated ────┘  trigger             └─ Confluence REST v2 (optional: publish a baseline as a page)
                          │
                   domain/model.js  (pure, unit-tested rules engine)
```

- `src/domain/model.js`: pure rules engine (graph build, ASIL inheritance, gaps, impact, readiness, matrix).
- `src/services/jira.js`: Jira REST v3 with paginated enhanced search and a 3-hop cross-project link expansion.
- `src/services/teamworkGraph.js`: Teamwork Graph curated queries (`jiraWorkItemDevelopmentArtifacts`, `jiraWorkItemGoals`, `atlassianUserInTeams`), with schema-tolerant fallbacks.
- `src/services/safety.js`: application services shared by every surface, so the UI, agent, MCP and gate always agree.
- `src/services/audit.js`: canonical JSON, SHA-256 sealing and hash-chain verification.
- `src/services/confluence.js`: optional Confluence publishing, offered only when a probe reaches Confluence.
- `src/index.js`: UI resolvers, 6 Rovo/MCP action handlers, the workflow validator and the suspect-link trigger.
- `src/frontend/*.jsx`: UI Kit (native rendering) issue panel and project page.
- `prompts/assessor-prompt.md`, `skills/iso26262-impact-analysis/SKILL.md`: agent prompt and Rovo skill.

**Runs on Atlassian:** no external servers or egress; data stays in Jira, the Teamwork Graph, Forge KVS and (optionally) Confluence on the same site.

**Security and integrity:** sign-off and re-verification identity always comes from the platform (`/myself`), never from LLM or browser inputs. Self-approval of ASIL C/D items is refused. Reads run `asUser`, so users only see what Jira lets them see. Audit records and baselines are SHA-256 sealed and chained; tampering is detected on every read, shown in the panel and refused by the gate. That makes tampering detectable, not impossible: a site admin can still edit app storage, and Jira's change history and the sign-off comments remain the independent record.

## Scale

One assessment loads up to 1,000 safety items per project or release, and says so on screen if a project has more (scope it to a fix version). The integration suite includes a 1,000-item safety case (50 goals with hazards, 200 FSRs, 200 TSRs, 200 unlabelled code items found through links, 300 tests). The cockpit assesses it with **12 Jira requests** (8 search pages of 100, then 4 batches of 50 linked items, fetched up to 5 at a time). Server work besides those requests is about **7 ms**, of which the rules engine takes 2 ms. A baseline of it fits in one Forge storage value. The cockpit footer shows the live load time for your own project.

## Develop and deploy

Prerequisites: Node.js 22 or 24 (Forge CLI requirement), `npm install -g @forge/cli`, and an Atlassian Cloud site with Jira. The Rovo agent needs Rovo, which Free-plan sites don't have. A Forge demo site has Jira, Confluence and Rovo for 90 days: `forge site provision`, then install with `--demo-site` in place of `--site`.

```powershell
npm install
npm run check          # manifest validation + type check + 42 tests
forge login            # your Atlassian email + API token
forge register         # replaces the placeholder app.id in manifest.yml
forge deploy -e production
forge install -e production --product jira --site <your-site>.atlassian.net
# after a deploy that adds scopes (e.g. the Confluence publishing scopes):
forge install --upgrade -e production --product jira --site <your-site>.atlassian.net
# optional, for baseline publishing on a site that has Confluence:
forge install -e production --product confluence --site <your-site>.atlassian.net
```

Then open any Jira project, choose **SafetyThread Cockpit** in the project sidebar, and click **Load AEB demo safety case**.

### Tests

```powershell
npm test
```

- `test/model.test.js`: rules engine, including suspect-link change detection, ISO 26262:2018 reference format, ASIL decomposition schemes, the score breakdown and the thread fingerprint (20 tests).
- `test/integration.test.js`: bundles the real backend with esbuild and runs it against an in-memory Jira, Teamwork Graph and Confluence that, like real Jira, return empty bodies for links and transitions. It covers the demo seed (including resuming an interrupted seed), bring-your-own-data classification, readiness, the issue panel, TWG evidence and the independence check, all 6 actions, the workflow gate, AI drafts, sign-off and self-approval, tamper detection and stale approvals, evidence-based re-verification (manual and CI build), baselines and Confluence publishing, and the 1,000-item scale run (20 tests).

## License

MIT
