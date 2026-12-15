// Thin Jira REST client for Forge. Calls run as the signed-in user, so the app never shows
// anything that user cannot already see in Jira. The hourly re-check has no user, so it runs
// inside runAsApp(), where the same calls go out as the app instead.
import api, { route } from '@forge/api';
import { AsyncLocalStorage } from 'node:async_hooks';

const actor = new AsyncLocalStorage();

/** Runs fn with every Jira call made as the app (used by the scheduled re-check). */
export function runAsApp(fn) {
  return actor.run('app', fn);
}

function jira() {
  return actor.getStore() === 'app' ? api.asApp() : api.asUser();
}

const ISSUE_FIELDS = [
  'summary', 'status', 'issuetype', 'priority', 'assignee', 'duedate',
  'resolution', 'resolutiondate', 'labels', 'updated', 'created', 'issuelinks', 'attachment',
];

async function getJson(res, what) {
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`${what} failed: ${res.status} ${body.slice(0, 300)}`);
  }
  return res.json();
}

export async function getBaseUrl() {
  const res = await jira().requestJira(route`/rest/api/3/serverInfo`);
  const info = await getJson(res, 'Reading site info');
  return String(info.baseUrl || '').replace(/\/$/, '');
}

export async function getProjectVersions(projectKey) {
  const res = await jira().requestJira(route`/rest/api/3/project/${projectKey}/versions`);
  return getJson(res, `Reading versions for ${projectKey}`);
}

export async function getVersion(versionId) {
  const res = await jira().requestJira(route`/rest/api/3/version/${versionId}`);
  return getJson(res, `Reading version ${versionId}`);
}

/** Runs a JQL search and pages through every result (enhanced search endpoint). */
export async function searchAll(jql, { max = 500 } = {}) {
  const issues = [];
  let nextPageToken;
  do {
    const body = { jql, fields: ISSUE_FIELDS, maxResults: 100, ...(nextPageToken ? { nextPageToken } : {}) };
    const res = await jira().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const page = await getJson(res, 'Searching issues');
    issues.push(...(page.issues || []));
    nextPageToken = page.nextPageToken;
  } while (nextPageToken && issues.length < max);
  return issues;
}

/** Returns changelog histories for one issue (newest page only is enough for status age). */
export async function getChangelog(issueKey) {
  const first = await getJson(
    await jira().requestJira(route`/rest/api/3/issue/${issueKey}/changelog?maxResults=100`),
    `Reading changelog for ${issueKey}`,
  );
  if (first.isLast !== false || !first.total || first.total <= 100) return first.values || [];
  const startAt = Math.max(0, first.total - 100);
  const last = await getJson(
    await jira().requestJira(route`/rest/api/3/issue/${issueKey}/changelog?startAt=${startAt}&maxResults=100`),
    `Reading changelog for ${issueKey}`,
  );
  return last.values || [];
}

/** Runs async work over items with a small concurrency limit, to stay within rate limits. */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** All comments on an issue (gate tickets rarely have more than a page). */
export async function getComments(issueKey) {
  const res = await jira().requestJira(route`/rest/api/3/issue/${issueKey}/comment?maxResults=100&orderBy=-created`);
  const page = await getJson(res, `Reading comments for ${issueKey}`);
  return page.comments || [];
}

/** Web links on an issue (Confluence pages, test reports, CI runs). */
export async function getRemoteLinks(issueKey) {
  const res = await jira().requestJira(route`/rest/api/3/issue/${issueKey}/remotelink`);
  return getJson(res, `Reading links for ${issueKey}`);
}

export async function getProject(projectKey) {
  const res = await jira().requestJira(route`/rest/api/3/project/${projectKey}`);
  return getJson(res, `Reading project ${projectKey}`);
}

export async function createIssue(fields) {
  const res = await jira().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  });
  return getJson(res, 'Creating issue');
}

/**
 * Emails people about an issue through Jira's own notification service (no data leaves Atlassian).
 * Always sent as the app, so it also reaches the person who ran the check.
 */
export async function notifyIssue(issueKey, { subject, textBody, htmlBody, accountIds = [], watchers = true }) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/notify`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      subject,
      textBody,
      htmlBody,
      to: { reporter: false, assignee: false, watchers, voters: false, users: accountIds.map((accountId) => ({ accountId })) },
    }),
  });
  if (!res.ok) throw new Error(`Sending notification failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
}
