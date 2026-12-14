// Thin Jira REST client for Forge. All calls run as the signed-in user,
// so the app never shows anything that user cannot already see in Jira.
import api, { route } from '@forge/api';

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
  const res = await api.asUser().requestJira(route`/rest/api/3/serverInfo`);
  const info = await getJson(res, 'Reading site info');
  return String(info.baseUrl || '').replace(/\/$/, '');
}

export async function getProjectVersions(projectKey) {
  const res = await api.asUser().requestJira(route`/rest/api/3/project/${projectKey}/versions`);
  return getJson(res, `Reading versions for ${projectKey}`);
}

export async function getVersion(versionId) {
  const res = await api.asUser().requestJira(route`/rest/api/3/version/${versionId}`);
  return getJson(res, `Reading version ${versionId}`);
}

/** Runs a JQL search and pages through every result (enhanced search endpoint). */
export async function searchAll(jql, { max = 500 } = {}) {
  const issues = [];
  let nextPageToken;
  do {
    const body = { jql, fields: ISSUE_FIELDS, maxResults: 100, ...(nextPageToken ? { nextPageToken } : {}) };
    const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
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
    await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/changelog?maxResults=100`),
    `Reading changelog for ${issueKey}`,
  );
  if (first.isLast !== false || !first.total || first.total <= 100) return first.values || [];
  const startAt = Math.max(0, first.total - 100);
  const last = await getJson(
    await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/changelog?startAt=${startAt}&maxResults=100`),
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
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/comment?maxResults=100&orderBy=-created`);
  const page = await getJson(res, `Reading comments for ${issueKey}`);
  return page.comments || [];
}

/** Web links on an issue (Confluence pages, test reports, CI runs). */
export async function getRemoteLinks(issueKey) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/remotelink`);
  return getJson(res, `Reading links for ${issueKey}`);
}

export async function getProject(projectKey) {
  const res = await api.asUser().requestJira(route`/rest/api/3/project/${projectKey}`);
  return getJson(res, `Reading project ${projectKey}`);
}

export async function createIssue(fields) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  });
  return getJson(res, 'Creating issue');
}
