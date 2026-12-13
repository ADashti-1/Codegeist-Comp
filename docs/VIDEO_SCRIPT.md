# Demo video script: SafetyThread (target 4:30, hard limit under 5:00)

Record at 1920×1080 with a clean Jira site, browser zoom at 110%, and notifications off. Load the demo beforehand in a project with key **AEB** so the issue keys look clean. Then record the "Load demo" click once more in a second empty project for the onboarding shot. Speak slowly; the word counts below fit the timings.

| Time | Screen | Voice-over |
|---|---|---|
| 0:00–0:20 | Title card: "SafetyThread: the ISO 26262 safety thread in Jira". Then a slow zoom on a car braking (stock footage, or just the title) | "When a car brakes on its own, software made that decision. ISO 26262 says every line of that software must trace back to a hazard, and forward to a test that proves it's safe. Today that thread lives in spreadsheets. SafetyThread puts it in Jira." |
| 0:20–0:45 | Empty project, open SafetyThread Cockpit, click **Load AEB demo safety case**, then the success message | "There's no setup. SafetyThread reads labels and links your team already uses. Let's load a real Autonomous Emergency Braking safety case: hazards, ASIL B and D safety goals, requirements, firmware and HIL tests." |
| 0:45–1:30 | Cockpit: score, *Not ready* verdict, stat cards, donut, matrix, findings table | "The cockpit is the safety manager's view. Readiness 63 out of 100: not ready, with four blockers. The ASIL D goal is only partly verified because a HIL test failed. The findings say exactly what's wrong and how to fix it. An ASIL A requirement sits under an ASIL B goal with no decomposition. A Lane Keep hazard has no safety goal. And here's an untraced hotfix, the kind of change that ends up in a recall report. What used to take weeks before an audit is now live." *(Read the real score off the screen.)* |
| 1:30–2:30 | Open the ramp-limiter issue. Impact tab, then Thread tab | "Now the engineer's view. I'm about to change the brake ECU ramp limiter. SafetyThread tells me this is a HIGH-risk, ASIL D change. It protects the goal 'avoid unintended braking' and the hazard 'rear-end collision at highway speed'. These are the tests I must re-run, and one is already failing. ASIL D also means an independent review from outside my team. The Thread tab shows the whole V-model, hazard to test." |
| 2:30–3:05 | Evidence tab | "This is where the Teamwork Graph comes in. Links say what *should* be connected; the graph says what really happened. These are the pull requests and deployments for this item, and the company goal it rolls up to. The graph also knows my teams, so SafetyThread checks I'm independent of the author before I can sign off." |
| 3:05–3:30 | Sign-off tab: choose *Approved with conditions*, type the rationale, record. Show the comment on the issue | "I record the change impact analysis. It's stored as an audit trail and posted on the issue. If the author tries to approve their own ASIL D change, SafetyThread refuses." |
| 3:30–3:45 | Try to move the issue to Done and show the validator error (optional, if the gate is configured) | "And the workflow gate means unsafe ASIL C/D work simply can't be closed." |
| 3:45–4:25 | Rovo chat, Safety Assessor: ask "Is AEB ready for the next safety release?", then "What does changing AEB-14 affect?" | "Everything is also available to Rovo. The Safety Assessor agent uses SafetyThread actions and an ISO 26262 impact-analysis skill. The same tools are exposed as an MCP server, so a coding agent in your IDE can ask 'is this change safety-relevant?' before it touches brake code." |
| 4:25–4:45 | Architecture slide (one engine feeding five surfaces) and the bonus logos | "One rules engine, five surfaces: issue panel, cockpit, release gate, Rovo agent and MCP. All built on Forge, Jira, Rovo and the Teamwork Graph. 21 automated tests." |
| 4:45–4:55 | Closing card | "SafetyThread. Know what every change puts at risk, before it becomes a recall." |

## Recording tips

- Show real interactions; don't cut away from a loading state if it's under 2 seconds.
- If the Evidence tab shows "No code linked yet" on your site, connect a GitHub or Bitbucket repo and push a branch named after the issue key (e.g. `AEB-14-ramp-limiter`) before recording.
- Upload to YouTube as **Public** and paste the URL into Devpost.
