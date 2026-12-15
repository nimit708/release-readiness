// Fetches Jira data and runs the pure engine. Shared by the Rovo actions and the dashboard.
import {
  getBaseUrl, getProjectVersions, getVersion, searchAll, getChangelog, mapLimit,
  getComments, getRemoteLinks, getProject, createIssue,
} from '../jira/client.js';
import { GATE_TYPES, gateTypeOf, releaseType, DEFAULT_GATE_CONFIG } from '../engine/gates.js';
import { resolveScope, openVersions } from '../engine/scope.js';
import { normaliseIssue, lastStatusChange } from '../engine/tickets.js';
import { buildReport } from '../engine/report.js';
import { toDay } from '../engine/dates.js';
import { overviewRow, sortOverview } from '../engine/history.js';
import { recordCheck } from './history.js';

export function cleanProjectKey(value) {
  const key = String(value || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{1,19}$/.test(key)) {
    throw new Error(`"${value}" is not a valid Jira project key.`);
  }
  return key;
}

function cleanVersionId(value) {
  const id = String(value || '').trim();
  if (!/^\d+$/.test(id)) throw new Error(`"${value}" is not a valid Jira version id.`);
  return id;
}

function jqlString(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export async function findReleases({ projectKey, releaseDate, releaseName }) {
  const key = cleanProjectKey(projectKey);
  const versions = await getProjectVersions(key);
  const today = toDay(new Date());
  const { matches, upcoming } = resolveScope(versions, { releaseDate, releaseName, today });
  return { projectKey: key, matches, upcoming };
}

export async function listReleases(projectKey) {
  const key = cleanProjectKey(projectKey);
  return { projectKey: key, releases: openVersions(await getProjectVersions(key)) };
}

export async function checkRelease({ projectKey, versionId }) {
  const key = cleanProjectKey(projectKey);
  const id = cleanVersionId(versionId);
  const [version, baseUrl] = await Promise.all([getVersion(id), getBaseUrl()]);
  const today = toDay(new Date());

  const rawInScope = await searchAll(`project = ${key} AND fixVersion = ${id} ORDER BY key ASC`);

  let rawDeferred = [];
  const notes = [];
  try {
    rawDeferred = await searchAll(
      `project = ${key} AND fixVersion WAS ${jqlString(version.name)} AND (fixVersion IS EMPTY OR fixVersion != ${id}) ORDER BY key ASC`,
    );
  } catch (e) {
    notes.push('Could not search for deferred tickets on this site; deferred count may be low.');
  }

  const issues = rawInScope.map((r) => normaliseIssue(r, baseUrl));
  const deferredIssues = rawDeferred.map((r) => normaliseIssue(r, baseUrl));

  const createdDays = {};
  for (const r of rawInScope) createdDays[r.key] = toDay(r.fields?.created);

  // Status age only matters for tickets that are still open.
  const open = issues.filter((i) => i.statusCategory !== 'done');
  const statusSince = {};
  await mapLimit(open, 5, async (issue) => {
    try {
      statusSince[issue.key] = lastStatusChange(await getChangelog(issue.key));
    } catch (e) {
      statusSince[issue.key] = null;
    }
  });

  // Gate tickets need their comments (sign-off) and web links (evidence).
  const gateDetails = {};
  await mapLimit(issues.filter((i) => gateTypeOf(i)), 3, async (issue) => {
    const [comments, remoteLinks] = await Promise.all([
      getComments(issue.key).catch(() => []),
      getRemoteLinks(issue.key).catch(() => []),
    ]);
    gateDetails[issue.key] = { comments, remoteLinks };
  });

  const report = buildReport({
    release: {
      id,
      name: version.name,
      description: version.description || '',
      releaseDate: version.releaseDate ? toDay(version.releaseDate) : null,
      released: Boolean(version.released),
      url: `${baseUrl}/projects/${key}/versions/${id}`,
    },
    issues,
    deferredIssues,
    statusSince,
    createdDays,
    gateDetails,
    today,
  });
  return { ...report, notes };
}

function adf(text) {
  return { type: 'doc', version: 1, content: text.split('\n').map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] })) };
}

/**
 * Creates the gate tickets a release still needs (one per missing required gate).
 * Runs as the signed-in user; the Rovo action asks them to confirm first.
 */
export async function createReleaseGates({ projectKey, versionId }) {
  const key = cleanProjectKey(projectKey);
  const id = cleanVersionId(versionId);
  const [version, project, baseUrl] = await Promise.all([getVersion(id), getProject(key), getBaseUrl()]);
  const type = releaseType(version.description);
  const required = DEFAULT_GATE_CONFIG.requiredGates[type];

  const labels = Object.values(GATE_TYPES).map((g) => g.label).join(', ');
  const existing = await searchAll(`project = ${key} AND fixVersion = ${id} AND labels in (${labels})`);
  const have = new Set(existing.map((r) => gateTypeOf({ labels: r.fields?.labels || [] })).filter(Boolean));

  const types = (project.issueTypes || []).filter((t) => !t.subtask).map((t) => t.name);
  const issueType = ['Task', 'Story'].find((n) => types.includes(n)) || types.find((t) => t !== 'Epic') || types[0];

  const created = [];
  for (const gate of required.filter((g) => !have.has(g))) {
    const def = GATE_TYPES[gate];
    const issue = await createIssue({
      project: { key },
      issuetype: { name: issueType },
      summary: `${def.title}: ${version.name}`,
      labels: [def.label, 'release-gate'],
      fixVersions: [{ id }],
      description: adf(
        `Release gate for ${version.name}. It passes when all of these are true:\n` +
        '1. This ticket is Done.\n' +
        '2. Evidence is attached: the test report file, or a web link to the results page.\n' +
        `3. The ${def.approverHint} adds a comment that says "Signed off".\n` +
        '4. The evidence is newer than the last code change in the release. If code changes after the test run, re-run it.',
      ),
    });
    created.push({ gate, key: issue.key, url: `${baseUrl}/browse/${issue.key}`, summary: `${def.title}: ${version.name}` });
  }

  return {
    release: version.name,
    releaseType: type,
    requiredGates: required,
    alreadyPresent: [...have],
    created,
    message: created.length ? `Created ${created.length} gate ticket(s).` : 'All required gate tickets already exist.',
  };
}

/** Runs a check and records it: daily snapshot, slip alert, trend. Used by the agent and the page. */
export async function checkAndRecord({ projectKey, versionId }) {
  const report = await checkRelease({ projectKey, versionId });
  const history = await recordCheck(cleanProjectKey(projectKey), report);
  return { ...report, history };
}

/**
 * Checks every upcoming (unreleased) release in a project, soonest first, up to `limit`.
 * Returns one row per release, worst verdict first.
 */
export async function checkUpcomingReleases({ projectKey, limit = 5 }) {
  const key = cleanProjectKey(projectKey);
  const today = toDay(new Date());
  const versions = openVersions(await getProjectVersions(key))
    .filter((v) => !v.releaseDate || v.releaseDate >= today)
    .slice(0, Math.max(1, Math.min(Number(limit) || 5, 8)));
  const rows = [];
  const errors = [];
  // Two at a time: fast enough for Forge's time limit, gentle enough on Jira's rate limits.
  await mapLimit(versions, 2, async (v) => {
    try {
      const report = await checkRelease({ projectKey: key, versionId: v.id });
      const history = await recordCheck(key, report);
      rows.push({ ...overviewRow(report), previousVerdict: history.previous?.verdict || null, slipped: history.slipped });
    } catch (e) {
      errors.push({ versionId: v.id, name: v.name, error: e.message });
    }
  });
  const sorted = sortOverview(rows);
  const counts = { ready: 0, atRisk: 0, notReady: 0 };
  for (const r of sorted) {
    if (r.verdict === 'READY') counts.ready += 1;
    else if (r.verdict === 'AT_RISK') counts.atRisk += 1;
    else counts.notReady += 1;
  }
  return { projectKey: key, checkedAt: new Date().toISOString(), counts, releases: sorted, errors };
}
