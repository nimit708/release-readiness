# Release Readiness for Jira

A Forge app that answers one question with evidence: **is this release ready to ship on its date?**

- **Rovo agent** "Release Readiness": ask *"Is Mortgages 4.2 ready for 15 Dec?"* in Rovo chat.
- **Jira project page** "Release readiness": pick a release, click *Check readiness*.
- **MCP tools**: the same checks, exposed to other agents through `rovo:mcp`.

The verdict (Ready, At risk, Not ready) and the score are computed in code, never by the LLM.
Rovo only explains the findings, and every finding links to its Jira ticket.

## What it checks today (day 1 build)

| Check | Type | Penalty |
| --- | --- | --- |
| Ticket blocked (status, `blocked` label or open "is blocked by" link) | Blocking | Not ready |
| Critical bug open (Bug with Highest / Blocker / Critical priority) | Blocking | Not ready |
| Other bug open | Advisory | 5 per ticket |
| Ticket in progress or not started | Advisory | 5 per ticket |
| Ticket overdue | Advisory | 5 per ticket |
| Ticket stale (no update, or same status, for N working days) | Advisory | 5 per ticket |

Stale threshold: 10 working days if the release is more than 15 days away, 5 if 6 to 15 days, 2 if 5 days or fewer.
Ready means no blocking finding and a score of at least 85.

### Test gates

Each release needs gate tickets, found by label: `gate-regression`, `gate-backout`, `gate-volumetric`.
A release whose version description contains `[hotfix]` needs only regression and backout.
A gate passes when all of these are true:

| Rule | If not | Type |
| --- | --- | --- |
| A gate ticket exists in the release | Gate missing | Blocking |
| The ticket is Done | Gate not done | Blocking |
| Evidence is attached (a file or a web link) | No evidence | Blocking |
| A comment says "Signed off" (optionally from a named approver) | Not signed off | Blocking |
| The evidence is newer than the last code change in the release | Evidence older than code | Advisory, -20 |

Until PR data is wired in, "last code change" is the latest time a non-gate ticket in the release moved to Done.
Missing gate tickets can be created from the dashboard button or by asking the agent; Rovo asks you to confirm first.

Coming next: PRs and deployments from the Teamwork Graph, JSM change request, and email notifications.

## Deploy it (about 10 minutes)

You need Node.js 22 and the Forge CLI, logged in (`forge login`).

```bash
cd ~/projects/release-readiness
npm install

# 1. Give the app its own id (rewrites app.id in manifest.yml)
forge register

# 2. Check the manifest and code
forge lint

# 3. Deploy and install on your site
forge deploy
forge install --site <your-site>.atlassian.net --product jira
```

Then open any Jira project. You will find **Release readiness** in the project sidebar (under Apps).
In Rovo chat, open the agent list and choose **Release Readiness**.

Changes after the first deploy: run `forge deploy` again. Run `forge install --upgrade` only when you
change scopes in `manifest.yml`.

## Seed a demo release

The script creates a release 5 days out with 12 work tickets (a critical bug, two in progress,
one overdue, one blocked by a ticket outside the release, the rest done) and three gates:
regression passes and then goes stale because a code change lands after it, backout passes,
and volumetric is still running.

```bash
export JIRA_SITE=https://<your-site>.atlassian.net
export JIRA_EMAIL=<your Atlassian email>
export JIRA_API_TOKEN=<token from id.atlassian.com, Security, API tokens>
export PROJECT_KEY=<your project key>
npm run seed
```

The ticket "Valuation callback retries on timeout" is meant to be left alone. After 2 working days it
shows up as stale, which is useful for the demo video.

## Share it (installation link)

```bash
forge deploy -e production
forge install -e production --site <your-site>.atlassian.net --product jira
```

Then in the [developer console](https://developer.atlassian.com/console/myapps/): open the app,
go to **Distribution**, turn on **Sharing**, fill in the short form (this app stores no personal data
outside Atlassian), and copy the **installation link**. Any Jira Cloud admin can install the app from it.

## Run the tests

```bash
npm test
```

## Layout

```
manifest.yml              Forge modules: Rovo agent, actions, MCP, Jira project page
src/index.js              Action handlers and dashboard resolver
src/core/readiness.js     Fetches Jira data and runs the engine
src/jira/client.js        Jira REST calls (run as the signed-in user)
src/engine/               Pure logic: scope, ticket classes, stale detection, scoring
src/frontend/index.jsx    Dashboard (UI Kit)
scripts/seed-demo.mjs     Demo data
test/                     Unit tests for the engine
```
