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
| **Issue panel: SafetyThread** | For any issue: its lifecycle level and ASIL (explicit or inherited), the **blast radius** of changing it, the hazards and safety goals at risk, the exact **tests to re-run** with their last result, sibling items that share a requirement, and findings with concrete fixes. It also shows **Teamwork Graph evidence** (PRs, commits, builds, deployments, goals) and an **independence check** (is the reviewer in the author's team?). A **sign-off** tab records the change impact analysis (audit trail plus Jira comment). |
| **Project page: SafetyThread Cockpit** | Safety-case **readiness score and verdict** (Ready, Conditional, Not ready), optionally per fix version. Also verification coverage, test results, ASIL distribution, V-model coverage, a **traceability matrix per safety goal** and every **finding**, ranked by severity and ASIL. One click loads a realistic demo safety case. |
| **Trigger: live suspect links** | When the text or ASIL of a hazard, goal, requirement or implementation changes, every passed test downstream is labelled `fusa-suspect` with a comment explaining why, and stops counting as evidence. Moving the test to Done again clears it. Housekeeping edits (status, assignee, links) are ignored, and the app ignores its own edits (`ignoreSelf`). |
| **Workflow validator: ASIL C/D release gate** | Blocks moving ASIL C/D items to Done while blocking findings exist or no approved impact analysis is recorded. |
| **Rovo agent: Safety Assessor** | Chat with your safety case: "What's the safety impact of changing AEB-14?", "Is AEB ready for release 2.3?", "Which ASIL D requirements have no tests?". Backed by 6 actions and an ISO 26262 impact-analysis **skill**. |
| **MCP server: SafetyThread MCP** | The same 5 read tools are exposed through `rovo:mcp`, so IDE agents and other MCP clients can ask "is this change safety relevant?" before they write code. |

### Labelling convention

| Label | Meaning |
|---|---|
| `fusa-hazard` | Hazard from the HARA |
| `fusa-safety-goal` | Safety goal |
| `fusa-fsr` / `fusa-tsr` | Functional / technical safety requirement |
| `fusa-test` | Verification (test case) |
| `fusa-impl` | Implementation, set explicitly (optional: any issue linked to a safety item counts as implementation) |
| `asil-qm`, `asil-a` … `asil-d` | ASIL. Unlabelled items inherit the highest ASIL of what they refine. |
| `asil-decomposed` | Declares a deliberate ASIL decomposition (suppresses the downgrade finding) |
| `test-failed` | Verification executed and failed |
| `fusa-suspect` | Set automatically: the test passed before something upstream changed, so it must be re-run |

Any Jira link type connects the chain. Direction comes from the lifecycle level, so teams don't need to agree on link semantics. Chains are followed **across projects**: for example, systems requirements in one project and software in another.

### Rules engine

| Rule | Severity | Finding | ISO 26262:2018 reference |
|---|---|---|---|
| HAZ-001 | blocker | Hazard has no safety goal | Part 3 cl. 6 (HARA) |
| SG-001 | blocker | Safety goal has no ASIL | Part 3 cl. 6 (ASIL determination) |
| SG-002 | blocker | Safety goal not refined into an FSR | Part 3 cl. 7 (functional safety concept) |
| FSR-001 | blocker (ASIL C/D) / major | FSR not refined into a TSR or implementation | Part 4 cl. 6 (technical safety concept) |
| TSR-001 | blocker (C/D) / major | TSR has no implementing work item | Part 8 cl. 6 (safety requirements traceability) |
| VER-001 | blocker (C/D) / major | Requirement has no verification | Part 8 cl. 9 (verification) |
| VER-002 | blocker | Linked verification failed | Part 8 cl. 9 |
| VER-003 | major | ASIL C/D requirement with no passed test yet | Part 8 cl. 9 |
| VER-004 | blocker (C/D) / major | Verification is suspect: passed before an upstream change | Part 8 cl. 8 (change management) |
| ASIL-001 | blocker | ASIL downgrade without declared decomposition | Part 9 cl. 5 (ASIL decomposition) |
| IMPL-001 | major | Implementation not traced to any requirement (unspecified functionality) | Part 8 cl. 6 |
| IMPL-002 | major | ASIL C/D implementation done but verification not passed | Part 8 cl. 9 |

The review-rigour policy (D/C: independent, cross-team review; B/A: peer review; QM: standard) is SafetyThread's own configurable policy. It mirrors the intent of ISO 26262 confirmation measures and does not reproduce the standard's tables.

## Architecture

```
Jira issue panel ─┐                      ┌─ Jira REST v3 (enhanced JQL search, links, comments, bulk create)
Project page ─────┤  resolvers           │
Workflow gate ────┼─► services/safety ───┼─ Teamwork Graph API (dev artifacts, goals, team membership)
Rovo agent ───────┤  (one code path)     │
MCP clients ──────┤  actions             └─ Forge KVS (impact-analysis audit trail, suspect reasons)
Issue-updated ────┘  trigger (suspect links)
                          │
                   domain/model.js  (pure, unit-tested rules engine)
```

- `src/domain/model.js`: pure rules engine (graph build, ASIL inheritance, gaps, impact, readiness, matrix).
- `src/services/jira.js`: Jira REST v3 with paginated enhanced search and a 3-hop cross-project link expansion.
- `src/services/teamworkGraph.js`: Teamwork Graph curated queries (`jiraWorkItemDevelopmentArtifacts`, `jiraWorkItemGoals`, `atlassianUserInTeams`), with schema-tolerant fallbacks.
- `src/services/safety.js`: application services shared by every surface, so the UI, agent, MCP and gate always agree.
- `src/index.js`: UI resolvers, 6 Rovo/MCP action handlers, the workflow validator and the suspect-link trigger.

**Runs on Atlassian:** no external servers or egress; data stays in Jira, the Teamwork Graph and Forge KVS. Forge reports the deployed version as eligible for the Runs on Atlassian program.
- `src/frontend/*.jsx`: UI Kit (native rendering) issue panel and project page.
- `prompts/assessor-prompt.md`, `skills/iso26262-impact-analysis/SKILL.md`: agent prompt and Rovo skill.

**Security:** the sign-off identity always comes from the platform (`/myself`), never from LLM inputs. Self-approval of ASIL C/D items is refused. Reads run `asUser`, so users only see what Jira lets them see.

## Develop and deploy

Prerequisites: Node.js 22 or 24 (Forge CLI requirement), `npm install -g @forge/cli`, an Atlassian Cloud developer site with Jira (and Rovo for the agent).

```powershell
npm install
npm run check          # manifest validation + type check + 28 tests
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

- `test/model.test.js`: rules engine, including suspect-link change detection and ISO references (16 tests).
- `test/integration.test.js`: bundles the real backend with esbuild and runs it against an in-memory Jira and Teamwork Graph that, like real Jira, returns empty bodies for links and transitions. It covers the demo seed (including resuming an interrupted seed), readiness, the issue panel, TWG evidence and the independence check, all 6 actions, the workflow gate, the sign-off/self-approval rules and the full suspect-link lifecycle (12 tests).

## License

MIT
