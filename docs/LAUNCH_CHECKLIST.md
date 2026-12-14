# Launch checklist: what you need to do

All code is written and verified offline: manifest valid, type check clean, 42/42 tests. The steps below need your Atlassian account, so only you can do them.

## 1. Atlassian developer site (5 min)
- [ ] Create a free cloud developer site: https://go.atlassian.com/cloud-dev (Jira). Free-plan sites have no Rovo, so for the Rovo agent use a Forge demo site as well: `forge site provision` (Jira, Confluence and Rovo, active 90 days), then `forge install -e production --demo-site --product jira` (and `--product confluence` for baseline publishing).
- [ ] Create an API token: https://id.atlassian.com/manage/api-tokens

## 2. Deploy (10 min), from the `safetythread` folder
```powershell
npm install
npm run check
forge login
forge register
forge deploy -e production
forge install -e production --product jira --site <your-site>.atlassian.net
```
- `forge register` writes your real `app.id` into manifest.yml. Keep that change.
- The Forge CLI officially supports Node 22 or 24. This machine has Node 26, which only prints a warning. If a command fails because of Node, install Node 24 and retry.
- If `forge deploy` rejects a `read:graph:*` scope (Teamwork Graph is in Preview), remove only that scope line and redeploy. The Evidence tab degrades gracefully.
- The manifest already has the `app.rovo` metadata Atlassian requires for apps with `rovo:skill`/`rovo:mcp` from 5 Jan 2027 (Forge accepts it on deploy). The offline schema in CLI 16.1 doesn't know it yet, so `npm run validate` checks that block against the documented limits itself.

## 3. Smoke test (10 min)
- [ ] Create an empty Jira project with key **AEB** (Scrum or Kanban, team-managed is fine).
- [ ] Project sidebar → **SafetyThread Cockpit** → **Load AEB demo safety case** → expect 19 issues, score 63, *Not ready*.
- [ ] Open AEB-14 (the ramp limiter) → SafetyThread panel → check Impact, Thread, Evidence and Sign-off.
- [ ] Rovo → Agents → **Safety Assessor** → "Is AEB ready for the next safety release?"
- [ ] Optional, for a richer Evidence tab: connect GitHub/Bitbucket to Jira and push a branch `AEB-14-ramp-limiter` with a PR.
- [ ] Optional: add the **SafetyThread ASIL C/D release gate** validator to the Done transition.

## 4. Judge access
- [ ] developer.atlassian.com → Console → SafetyThread → **Distribution** → enable sharing → copy the **installation link**.
- [ ] Paste it into Devpost and into docs/JUDGE_GUIDE.md.

## 5. Video
- [ ] Record following docs/VIDEO_SCRIPT.md (under 5 minutes), upload to YouTube as **Public**.

## 6. Devpost
- [ ] Paste sections from docs/DEVPOST.md. Category: **Apps for Specialized Industries**. Bonus: **Agents**, **MCP**, **Teamwork Graph**.
- [ ] Push this folder to a public GitHub repo and link it.
- [ ] Optional, for the Marketplace bonus: submit the app for a Marketplace listing and paste the listing or review-ticket link.
