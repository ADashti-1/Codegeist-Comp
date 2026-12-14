# SafetyThread

**ISO 26262 functional-safety traceability, change impact analysis, evidence-weighted engineering intelligence, and release readiness for automotive software teams, inside Jira.**

Codegeist 2026 · Category: **Apps for Specialized Industries (Automotive)** · Bonus: **Best Agents (Rovo)** · **Best app with Atlassian MCP** · **Best apps with Teamwork Graph integration**

---

## The problem

A modern car runs on an often-cited ~100 million lines of code. Braking, steering and driver-assistance software is governed by **ISO 26262**, the functional-safety standard. It requires an unbroken, auditable *thread* from each hazard, through safety goals (rated ASIL A–D) and requirements, to the code that implements them and the tests that verify them. When anything changes, ISO 26262 requires a **change impact analysis** before release.

Today that thread lives in spreadsheets and heavyweight ALM tools, while the actual work happens in Jira. The result:

- Engineers change ASIL D brake code without knowing which safety goal it protects.
- Safety managers spend weeks before every audit or homologation rebuilding trace matrices by hand.
- Failed or missing verification is discovered at assessment time, not at merge time.
- Finding the right, workload-balanced, and ISO 26262-independent engineer to resolve and review a finding is guesswork.

## What SafetyThread does

SafetyThread turns ordinary Jira issues and links into a living ISO 26262 safety case. It needs no admin setup, custom fields or new issue types: just labels and links your team already uses, rendered natively inside Jira using Atlassian Design System tokens (`--ds-*`).

| Surface | What it gives you |
|---|---|
| **Issue panel: SafetyThread** | For any issue: its lifecycle level and ASIL (explicit or inherited), the **blast radius** of changing it, hazards and safety goals at risk, exact **tests to re-run** with their last result, sibling items, and findings with concrete fixes. Shows **Teamwork Graph evidence** (PRs, commits, builds, deployments, goals) and an **independence check** (is the reviewer in the author's team?). A **sign-off** tab records the change impact analysis (audit trail plus Jira comment). |
| **Project page: SafetyThread Cockpit** | 8 native Atlassian tabs: **Overview** (readiness score, verdict, traceability matrix, findings & gated Quick Fix, Markdown export, AEB demo controls), **Traceability** (interactive Safety Graph Explorer + Live Change Impact Analysis), **Findings** (multi-step Safety Investigator, multiple resolution options, Engineering Intelligence & Resource Allocation, Quick Fix preview/approval), **Workflows** (dependency-ordered remediation task orchestration & team allocation), **Safety Case** (living GSN editor with evidence sufficiency & AI proposals), **Baselines** (Evidence Freshness Monitor, Impact History, Audit Logs, AEB Digital Twin simulator), **AI Assessor**, and **Rules**. |
| **Workflow validator: ASIL C/D release gate** | Blocks moving ASIL C/D items to Done while blocking findings exist or no approved change impact analysis is recorded. |
| **Rovo agent: Safety Assessor** | Chat with your safety case: *"What's the safety impact of changing AEB-14?"*, *"Is AEB ready for release 2.3?"*, *"Which ASIL D requirements have no tests?"*. Backed by **8 actions** and an ISO 26262 impact-analysis **skill**. |
| **MCP server: SafetyThread MCP** | Exposes **7 MCP tools** through `rovo:mcp`, so IDE agents and other MCP clients can query safety impact, traceability gaps, readiness, and evidence before writing code. |

---

## Evidence-Weighted Engineering Intelligence & Resource Allocation Engine

Integrated directly into **Findings** and **Workflows**, SafetyThread analyses Jira project history, remaining time estimates, components, issue links, and Teamwork Graph team memberships to recommend who should investigate, remediate, and independently review each finding:

- **Evidence-Backed Capability Graph**: Builds engineer profiles from completed Jira issues, lifecycle stages, ASIL history, components, technical domain tokens, linked-issue collaborations, and Teamwork Graph teams. Never infers competence from names or job titles.
- **Two-Stage Ranking**:
  - **Stage A — Hard Eligibility Constraints**: Filters out inactive/non-assignable users, project-restricted users, and ISO 26262 ASIL C/D independence violations (excluding authors, remediation owners, and shared Teamwork Graph teams) before scoring.
  - **Stage B — Multi-Factor Weighted Suitability Scoring**: Evaluates 8 independent factors (`Technical expertise 25%`, `Similar experience 20%`, `Safety / ASIL 15%`, `Subsystem familiarity 10%`, `Workload capacity 10%`, `Availability / deadline 10%`, `Collaboration 5%`, `Delivery reliability 5%`) across 5 configurable weighting profiles (`Balanced`, `ASIL D Verification`, `Software Implementation`, `Urgent Release Blocker`, `Cross-Subsystem`) plus custom weight normalisation. Missing evidence is excluded from `applicableWeights` (never scored as `0` or `100`) and disclosed via a separate `confidenceScore` / `confidenceLevel` (`HIGH` / `MODERATE` / `LOW`).
- **Workload-Aware Team Allocation & Counterfactual Scenarios**: Uses remaining effort hours (disclosing missing Jira estimates), simulates capacity updates across dependency-ordered tasks, enforces independent reviewers, and compares **Balanced**, **Expertise-First**, and **Deadline-First** strategies side-by-side.
- **Auditable Human Decisions & Controlled Outcome Feedback**: Engineers can **Accept**, **Override**, **Reject**, or add a **Collaborator** with a required rationale recorded in Forge KVS. Weight calibration proposals are gated behind at least 5 completed outcome-tracked decisions and are never silently auto-applied.

---

### Labelling convention

| Label | Meaning |
|---|---|
| `fusa-hazard` | Hazard from the HARA |
| `fusa-safety-goal` | Safety goal |
| `fusa-fsr` / `fusa-tsr` | Functional / technical safety requirement |
| `fusa-sys-req` / `fusa-sw-req` | System / software safety requirement |
| `fusa-test` | Verification (test case) |
| `fusa-impl` | Implementation, set explicitly (optional: any issue linked to a safety item counts as implementation) |
| `asil-qm`, `asil-a` … `asil-d` | ASIL. Unlabelled items inherit the highest ASIL of what they refine. |
| `asil-decomposed` | Declares a deliberate ASIL decomposition (suppresses `ASIL-001` when ≥ 2 independent siblings exist) |
| `test-failed` | Verification executed and failed |

Any Jira link type connects the chain. Direction comes from the lifecycle level, so teams don't need to agree on link semantics. Chains are followed **across projects**: for example, systems requirements in one project and software in another.

### Rules engine

| Rule | Severity | Finding |
|---|---|---|
| HAZ-001 | blocker | Hazard has no safety goal |
| SG-001 | blocker | Safety goal has no ASIL |
| SG-002 | blocker | Safety goal not refined into an FSR |
| FSR-001 | blocker (ASIL C/D) / major | FSR not refined into a TSR or implementation |
| TSR-001 | blocker (C/D) / major | TSR has no implementing work item |
| VER-001 | blocker (C/D) / major | Requirement has no verification |
| VER-002 | blocker | Linked verification failed |
| VER-003 | major | ASIL C/D requirement with no passed test yet |
| ASIL-001 | blocker | ASIL downgrade without declared decomposition |
| ASIL-002 | blocker | Incomplete ASIL decomposition (fewer than 2 redundant child branches) |
| IMPL-001 | major | Implementation not traced to any requirement (unspecified functionality) |
| IMPL-002 | major | ASIL C/D implementation done but verification not passed |

The review-rigour policy (D/C: independent, cross-team review; B/A: peer review; QM: standard) is SafetyThread's own configurable policy. It mirrors the intent of ISO 26262 confirmation measures and does not reproduce the standard's tables.

## Architecture

```
Jira issue panel (UI Kit) ──┐                          ┌─ Jira REST v3 (enhanced JQL, links, comments, workload, users)
Cockpit (Custom UI, 8 tabs) ┼─► resolvers / workspace ─┼─ Teamwork Graph API (dev artifacts, goals, team membership)
Workflow gate / Trigger ────┤                          └─ Forge KVS (impact sign-offs, GSN, evidence, intel decisions)
Rovo agent & MCP clients ───┘
                                  │
                    src/domain/ (pure, unit-tested rules, GSN, impact, intelligence)
```

- `src/domain/model.js`: pure rules engine (graph build, ASIL inheritance, gaps, impact, readiness, matrix).
- `src/domain/intelligence/`: modular Engineering Intelligence engine (`capabilityGraph.js`, `eligibility.js`, `suitabilityScoring.js`, `workloadAnalysis.js`, `allocationEngine.js`, `scenarioAnalysis.js`, `outcomeFeedback.js`, `engineeringInvestigator.js`).
- `src/domain/`: `graphExplorer.js`, `changeImpact.js`, `evidenceFreshness.js`, `gsn.js`, `investigator.js`, `quickFixes.js`, `workflowOrchestrator.js`, `digitalTwin.js`, `demo-data.js`.
- `src/services/jira.js`: Jira REST v3 with paginated enhanced search, 3-hop cross-project link expansion, changelog, assignable users, and project workload.
- `src/services/teamworkGraph.js`: Teamwork Graph curated queries (`jiraWorkItemDevelopmentArtifacts`, `jiraWorkItemGoals`, `atlassianUserInTeams`), with schema-tolerant fallbacks.
- `src/services/safety.js` & `src/services/workspace.js`: application services shared by every surface, so the UI, agent, MCP, and gate always agree.
- `src/index.js`: UI resolvers, 8 Rovo / 7 MCP action handlers, `avi:jira:updated:issue` trigger, and workflow validator.
- `src/cockpit/`: Atlassian-native Custom UI Cockpit (`App.jsx`, `tabs/*.jsx`, `components/EngineeringIntelligencePanel.jsx`, `styles.css` using `--ds-*` tokens).
- `src/frontend/issue-panel.jsx`: UI Kit (native rendering) issue panel.
- `prompts/assessor-prompt.md`, `skills/iso26262-impact-analysis/SKILL.md`: agent prompt and Rovo skill.

**Security:** the sign-off identity always comes from the platform (`/myself`), never from LLM inputs. Self-approval of ASIL C/D items is refused. Reads run `asUser`, so users only see what Jira lets them see.

## Develop and deploy

Prerequisites: Node.js 22 or 24 (Forge CLI requirement), `npm install -g @forge/cli`, an Atlassian Cloud developer site with Jira (and Rovo for the agent).

```powershell
npm install
npm run build:cockpit  # bundles src/cockpit/ into static/cockpit/
npm run check          # manifest validation + typecheck + 45 tests
forge login            # your Atlassian email + API token
forge register         # replaces the placeholder app.id in manifest.yml
forge deploy -e production
forge install -e production --product jira --site <your-site>.atlassian.net
```

Then open any Jira project, choose **SafetyThread Cockpit** in the project sidebar, and click **Load AEB demo safety case**.

### Tests

```powershell
npm test
```

45 automated tests across `test/*.test.js`:
- `test/engineeringIntelligence.test.js`: weighted scoring, weight normalisation, missing evidence exclusion, Stage A hard constraints, ASIL C/D independence, workload-aware allocation, counterfactual scenarios, and auditable decision feedback.
- `test/model.test.js` & `test/integration.test.js`: rules engine, demo seed, readiness, issue panel, Teamwork Graph, Rovo/MCP actions, workflow gate, and sign-off/self-approval rules.
- `test/changeImpact.test.js`, `test/evidenceFreshness.test.js`, `test/gsn.test.js`, `test/investigator.test.js`, `test/quickFixes.test.js`, `test/workflowOrchestrator.test.js`, `test/graphExplorer.test.js`, `test/digitalTwin.test.js`.

## License

MIT
