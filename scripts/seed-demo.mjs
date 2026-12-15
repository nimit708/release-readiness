#!/usr/bin/env node
// Seeds a demo release into a Jira project so the Release Readiness agent has something to check.
//
// Usage (on your own machine, with your own token):
//   export JIRA_SITE=https://your-site.atlassian.net
//   export JIRA_EMAIL=you@example.com
//   export JIRA_API_TOKEN=...            # from id.atlassian.com > Security > API tokens
//   export PROJECT_KEY=MORT
//   node scripts/seed-demo.mjs
//
// Optional: RELEASE_NAME (default "Mortgages 4.2"), RELEASE_DATE (default 5 days from today).
// Your token is only used for these Jira calls and is never written to disk.

const { JIRA_SITE, JIRA_EMAIL, JIRA_API_TOKEN, PROJECT_KEY } = process.env;
if (!JIRA_SITE || !JIRA_EMAIL || !JIRA_API_TOKEN || !PROJECT_KEY) {
  console.error('Set JIRA_SITE, JIRA_EMAIL, JIRA_API_TOKEN and PROJECT_KEY first. See the comment at the top of this file.');
  process.exit(1);
}

const site = JIRA_SITE.replace(/\/$/, '');
const auth = 'Basic ' + Buffer.from(`${JIRA_EMAIL}:${JIRA_API_TOKEN}`).toString('base64');
const releaseName = process.env.RELEASE_NAME || 'Mortgages 4.2';
const releaseDate = process.env.RELEASE_DATE || new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);

async function jira(method, path, body) {
  const res = await fetch(`${site}${path}`, {
    method,
    headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function attach(key, filename, text) {
  const form = new FormData();
  form.append('file', new Blob([text], { type: 'text/plain' }), filename);
  const res = await fetch(`${site}/rest/api/3/issue/${key}/attachments`, {
    method: 'POST',
    headers: { Authorization: auth, 'X-Atlassian-Token': 'no-check', Accept: 'application/json' },
    body: form,
  });
  if (!res.ok) throw new Error(`attach ${filename} to ${key} -> ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

const doc = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

async function transitionTo(key, category) {
  const { transitions } = await jira('GET', `/rest/api/3/issue/${key}/transitions`);
  const t = transitions.find((x) => x.to?.statusCategory?.key === category);
  if (!t) { console.warn(`  ! no transition to "${category}" for ${key}; leaving as is`); return; }
  await jira('POST', `/rest/api/3/issue/${key}/transitions`, { transition: { id: t.id } });
}

async function getOrCreateProject() {
  try {
    return await jira('GET', `/rest/api/3/project/${PROJECT_KEY}`);
  } catch (e) {
    if (!/-> 404/.test(e.message)) throw e;
  }
  console.log(`Project ${PROJECT_KEY} not found, creating it...`);
  const me = await jira('GET', '/rest/api/3/myself');
  const templates = [
    'com.pyxis.greenhopper.jira:gh-simplified-scrum-classic',
    'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic',
    'com.atlassian.jira-core-project-templates:jira-core-simplified-task-tracking',
  ];
  for (const projectTemplateKey of templates) {
    try {
      await jira('POST', '/rest/api/3/project', {
        key: PROJECT_KEY,
        name: process.env.PROJECT_NAME || 'Mortgages',
        projectTypeKey: projectTemplateKey.includes('greenhopper') ? 'software' : 'business',
        projectTemplateKey,
        leadAccountId: me.accountId,
        assigneeType: 'UNASSIGNED',
      });
      console.log(`Created project ${PROJECT_KEY} (${projectTemplateKey.split(':')[1]})`);
      return await jira('GET', `/rest/api/3/project/${PROJECT_KEY}`);
    } catch (e) {
      console.warn(`  could not create with ${projectTemplateKey.split(':')[1]}: ${e.message.slice(0, 160)}`);
    }
  }
  throw new Error(`Could not create project ${PROJECT_KEY}. Create a Scrum project with key ${PROJECT_KEY} in Jira, then run this again.`);
}

async function main() {
  const project = await getOrCreateProject();
  const me = await jira('GET', '/rest/api/3/myself');
  const owner = { accountId: me.accountId };
  const types = (project.issueTypes || []).filter((t) => !t.subtask).map((t) => t.name);
  const pick = (...names) => names.find((n) => types.includes(n)) || types.find((t) => t !== 'Epic') || types[0];
  const storyType = pick('Story', 'Task');
  const taskType = pick('Task', 'Story');
  const bugType = pick('Bug', 'Task');
  console.log(`Project ${PROJECT_KEY}: using types ${storyType}, ${taskType}, ${bugType}`);

  const versions = await jira('GET', `/rest/api/3/project/${PROJECT_KEY}/versions`);
  let version = versions.find((v) => v.name === releaseName);
  if (!version) {
    version = await jira('POST', '/rest/api/3/version', {
      name: releaseName, projectId: Number(project.id), releaseDate, description: 'Demo release seeded for Release Readiness [minor]',
    });
    console.log(`Created release ${releaseName} (${releaseDate}), id ${version.id}`);
  } else {
    console.log(`Using existing release ${releaseName}, id ${version.id}`);
  }

  const yesterday = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  const tickets = [
    { summary: 'Affordability calculator uses new income bands', type: storyType, state: 'done' },
    { summary: 'Update rate table for 2-year fixed products', type: storyType, state: 'done' },
    { summary: 'Broker portal: show product expiry date', type: storyType, state: 'done' },
    { summary: 'Remove legacy LTV rounding', type: taskType, state: 'done' },
    { summary: 'Decision-in-principle API returns reason codes', type: storyType, state: 'done' },
    { summary: 'Audit log for offer letter changes', type: storyType, state: 'done' },
    { summary: 'Offer letter PDF shows wrong ERC dates', type: bugType, state: 'indeterminate', priority: 'Highest' },
    { summary: 'Remortgage journey: retain product selection on back', type: storyType, state: 'indeterminate' },
    { summary: 'Valuation callback retries on timeout', type: storyType, state: 'indeterminate', note: 'leave untouched: becomes stale' },
    { summary: 'Feature flag for new affordability rules', type: taskType, state: 'new', due: yesterday },
    { summary: 'Switch credit check to v3 endpoint', type: storyType, state: 'new', blockedBy: 'Credit bureau sandbox access' },
    { summary: 'Credit bureau sandbox access', type: taskType, state: 'indeterminate', outOfRelease: true },
  ];

  const created = {};
  for (const t of tickets) {
    const fields = {
      project: { key: PROJECT_KEY },
      summary: t.summary,
      issuetype: { name: t.type },
      description: doc(t.note ? `Seeded demo ticket (${t.note}).` : 'Seeded demo ticket.'),
      ...(t.outOfRelease ? {} : { fixVersions: [{ id: String(version.id) }] }),
      ...(t.due ? { duedate: t.due } : {}),
      assignee: owner,
    };
    if (t.priority) fields.priority = { name: t.priority };
    let issue;
    try {
      issue = await jira('POST', '/rest/api/3/issue', { fields });
    } catch (e) {
      if (t.priority) { delete fields.priority; issue = await jira('POST', '/rest/api/3/issue', { fields }); }
      else throw e;
    }
    created[t.summary] = issue.key;
    if (t.state !== 'new') await transitionTo(issue.key, t.state);
    console.log(`  ${issue.key}  ${t.state.padEnd(13)} ${t.summary}`);
  }

  // Make "Switch credit check" blocked by "Credit bureau sandbox access".
  for (const t of tickets.filter((x) => x.blockedBy)) {
    const blocked = created[t.summary];
    const blocker = created[t.blockedBy];
    await jira('POST', '/rest/api/3/issueLink', { type: { name: 'Blocks' }, inwardIssue: { key: blocked }, outwardIssue: { key: blocker } });
    // Check the direction the way the app reads it, and flip it if this site disagrees.
    const check = await jira('GET', `/rest/api/3/issue/${blocked}?fields=issuelinks`);
    const ok = (check.fields.issuelinks || []).some((l) => l.inwardIssue?.key === blocker && /blocked by/i.test(l.type?.inward || ''));
    if (!ok) {
      const wrong = (check.fields.issuelinks || []).find((l) => l.outwardIssue?.key === blocker);
      if (wrong) await jira('DELETE', `/rest/api/3/issueLink/${wrong.id}`);
      await jira('POST', '/rest/api/3/issueLink', { type: { name: 'Blocks' }, inwardIssue: { key: blocker }, outwardIssue: { key: blocked } });
    }
    console.log(`  ${blocked} is blocked by ${blocker}`);
  }

  // ---- Test gates ----
  // Order matters: regression passes, THEN code changes, THEN backout passes.
  // So regression shows "evidence older than code", backout passes, volumetric is still running.
  const gateTicket = async (label, summary) => {
    const issue = await jira('POST', '/rest/api/3/issue', { fields: {
      project: { key: PROJECT_KEY }, summary, issuetype: { name: taskType }, labels: [label, 'release-gate'],
      fixVersions: [{ id: String(version.id) }], description: doc('Seeded release gate.'), assignee: owner,
    } });
    return issue.key;
  };
  const signOff = (key, text) => jira('POST', `/rest/api/3/issue/${key}/comment`, { body: doc(text) });

  const reg = await gateTicket('gate-regression', `Regression testing: ${releaseName}`);
  await attach(reg, 'regression-report.txt', `Regression suite for ${releaseName}\n412 passed, 0 failed\nRun at ${new Date().toISOString()}\n`);
  await signOff(reg, 'Regression signed off. 412/412 passed.');
  await transitionTo(reg, 'done');
  console.log(`  ${reg}  gate          Regression testing (passes now, goes stale below)`);

  await sleep(2000);
  const late = await jira('POST', '/rest/api/3/issue', { fields: {
    project: { key: PROJECT_KEY }, summary: 'Fix rounding in affordability bands (merged after regression)', issuetype: { name: taskType },
    fixVersions: [{ id: String(version.id) }], assignee: owner, description: doc('Seeded demo ticket: a code change that lands after the regression run.'),
  } });
  await transitionTo(late.key, 'done');
  console.log(`  ${late.key}  done          Late code change after regression`);

  await sleep(2000);
  const back = await gateTicket('gate-backout', `Backout / rollback rehearsal: ${releaseName}`);
  await attach(back, 'backout-rehearsal.txt', `Backout rehearsal for ${releaseName}\nRolled back to previous release in 6m 40s\nData checks: OK\n`);
  await signOff(back, 'Backout rehearsal signed off by release manager.');
  await transitionTo(back, 'done');
  console.log(`  ${back}  gate          Backout rehearsal (passes)`);

  const vol = await gateTicket('gate-volumetric', `Volumetric / performance testing: ${releaseName}`);
  await transitionTo(vol, 'indeterminate');
  console.log(`  ${vol}  gate          Volumetric testing (still running)`);

  console.log(`\nDone. Open Jira > ${PROJECT_KEY} > Release readiness, or ask the agent: "Is ${releaseName} ready for ${releaseDate}?"`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
