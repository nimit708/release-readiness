#!/usr/bin/env node
// Adds to the demo created by seed-demo.mjs:
//   1. gives every unassigned ticket in the project an owner (you), so owners show on screen;
//   2. creates two more releases so the "upcoming releases" overview has something to compare:
//      - Mortgages 4.2.1, a hotfix in 2 days that is Ready (all done, gates signed off);
//      - Mortgages 4.3, in 19 days, that is At risk (gates passed, 4 tickets still in progress).
// Safe to run more than once: existing releases are left alone.
//
// Same environment variables as seed-demo.mjs: JIRA_SITE, JIRA_EMAIL, JIRA_API_TOKEN, PROJECT_KEY.

const { JIRA_SITE, JIRA_EMAIL, JIRA_API_TOKEN, PROJECT_KEY } = process.env;
if (!JIRA_SITE || !JIRA_EMAIL || !JIRA_API_TOKEN || !PROJECT_KEY) {
  console.error('Set JIRA_SITE, JIRA_EMAIL, JIRA_API_TOKEN and PROJECT_KEY first, or run: npm run demo:extra');
  process.exit(1);
}

const site = JIRA_SITE.replace(/\/$/, '');
const auth = 'Basic ' + Buffer.from(`${JIRA_EMAIL}:${JIRA_API_TOKEN}`).toString('base64');
const day = (offset) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

async function searchKeys(jql) {
  const keys = [];
  let nextPageToken;
  do {
    const page = await jira('POST', '/rest/api/3/search/jql', { jql, fields: ['summary'], maxResults: 100, ...(nextPageToken ? { nextPageToken } : {}) });
    keys.push(...(page.issues || []).map((i) => i.key));
    nextPageToken = page.nextPageToken;
  } while (nextPageToken);
  return keys;
}

async function main() {
  const project = await jira('GET', `/rest/api/3/project/${PROJECT_KEY}`);
  const me = await jira('GET', '/rest/api/3/myself');
  const owner = { accountId: me.accountId };
  const types = (project.issueTypes || []).filter((t) => !t.subtask).map((t) => t.name);
  const pick = (...names) => names.find((n) => types.includes(n)) || types.find((t) => t !== 'Epic') || types[0];
  const storyType = pick('Story', 'Task');
  const taskType = pick('Task', 'Story');

  // 1. Owners
  const unassigned = await searchKeys(`project = ${PROJECT_KEY} AND assignee IS EMPTY`);
  for (const key of unassigned) {
    await jira('PUT', `/rest/api/3/issue/${key}/assignee`, owner);
  }
  console.log(`Assigned ${unassigned.length} ticket(s) to ${me.displayName}.`);

  const versions = await jira('GET', `/rest/api/3/project/${PROJECT_KEY}/versions`);

  const ticket = async (version, summary, type = storyType, extra = {}) => {
    const issue = await jira('POST', '/rest/api/3/issue', { fields: {
      project: { key: PROJECT_KEY }, summary, issuetype: { name: type }, assignee: owner,
      fixVersions: [{ id: String(version.id) }], description: doc('Seeded demo ticket.'), ...extra,
    } });
    return issue.key;
  };
  const passedGate = async (version, label, title, file, text, comment) => {
    const key = await ticket(version, `${title}: ${version.name}`, taskType, { labels: [label, 'release-gate'], description: doc('Seeded release gate.') });
    await attach(key, file, text);
    await jira('POST', `/rest/api/3/issue/${key}/comment`, { body: doc(comment) });
    await transitionTo(key, 'done');
    return key;
  };
  const ensureVersion = async (name, releaseDate, description) => {
    const found = versions.find((v) => v.name === name);
    if (found) { console.log(`Release ${name} already exists, leaving it alone.`); return null; }
    const v = await jira('POST', '/rest/api/3/version', { name, projectId: Number(project.id), releaseDate, description });
    console.log(`Created release ${name} (${releaseDate})`);
    return v;
  };

  // 2a. Hotfix that is Ready: code done first, then gates, so the evidence is newer than the code.
  const hotfix = await ensureVersion('Mortgages 4.2.1', day(2), 'Hotfix for broker portal [hotfix]');
  if (hotfix) {
    for (const s of ['Broker portal: fix expiry date timezone', 'Rate table: correct 2-year fixed label', 'Hotfix: bump document service client']) {
      const k = await ticket(hotfix, s, taskType);
      await transitionTo(k, 'done');
      console.log(`  ${k}  done          ${s}`);
    }
    await sleep(2000);
    const reg = await passedGate(hotfix, 'gate-regression', 'Regression testing', 'regression-report.txt',
      `Regression suite for Mortgages 4.2.1\n198 passed, 0 failed\nRun at ${new Date().toISOString()}\n`, 'Regression signed off. 198/198 passed.');
    const back = await passedGate(hotfix, 'gate-backout', 'Backout / rollback rehearsal', 'backout-rehearsal.txt',
      'Backout rehearsal for Mortgages 4.2.1\nRolled back in 4m 10s\nData checks: OK\n', 'Backout rehearsal signed off by release manager.');
    console.log(`  ${reg}, ${back}  gates passed (hotfix needs regression and backout only)`);
  }

  // 2b. Next release that is At risk: gates passed, but four tickets are still in progress.
  const next = await ensureVersion('Mortgages 4.3', day(19), 'Q1 mortgage product changes [minor]');
  if (next) {
    for (const s of ['Green mortgage product: eligibility rules', 'Offer letter: add green mortgage wording', 'Underwriting API: new income types', 'Broker portal: product comparison table']) {
      const k = await ticket(next, s);
      await transitionTo(k, 'done');
      console.log(`  ${k}  done          ${s}`);
    }
    await sleep(2000);
    await passedGate(next, 'gate-regression', 'Regression testing', 'regression-report.txt',
      `Regression suite for Mortgages 4.3\n455 passed, 0 failed\nRun at ${new Date().toISOString()}\n`, 'Regression signed off. 455/455 passed.');
    await passedGate(next, 'gate-backout', 'Backout / rollback rehearsal', 'backout-rehearsal.txt',
      'Backout rehearsal for Mortgages 4.3\nRolled back in 7m 05s\nData checks: OK\n', 'Backout rehearsal signed off by release manager.');
    await passedGate(next, 'gate-volumetric', 'Volumetric / performance testing', 'volumetric-report.txt',
      'Load test for Mortgages 4.3\nPeak 1,200 req/s for 30 min\np95 latency 410 ms (target 800 ms)\n', 'Volumetric testing signed off by performance lead.');
    for (const s of ['Green mortgage: EPC certificate upload', 'Customer email: green mortgage confirmation', 'Reporting: green lending dashboard', 'Accessibility fixes on application form']) {
      const k = await ticket(next, s);
      await transitionTo(k, 'indeterminate');
      console.log(`  ${k}  in progress   ${s}`);
    }
  }

  console.log('\nDone. On the Release readiness page, click "Check all upcoming releases".');
  console.log('Expected: Mortgages 4.2 Not ready, Mortgages 4.3 At risk (80), Mortgages 4.2.1 Ready (100).');
  console.log('Slip demo: check 4.2.1 (Ready), move its regression gate back to In Progress, check again.');
}

main().catch((e) => { console.error(e.message); process.exit(1); });
