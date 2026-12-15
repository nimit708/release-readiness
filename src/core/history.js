// Keeps a daily snapshot of each release's readiness in Forge storage, emails people through Jira
// when a release slips, and re-checks tracked releases on a schedule.
import { kvs, WhereConditions } from '@forge/kvs';
import { getProject, notifyIssue, runAsApp } from '../jira/client.js';
import { isSlip, snapshotOf, trendFrom, trendSentence, slipMessage, alertIssueKey } from '../engine/history.js';

const MAX_TRACKED_PER_RUN = 5;

const keys = {
  last: (versionId) => `last:${versionId}`,
  snap: (versionId, day) => `snap:${versionId}:${day}`,
  snapPrefix: (versionId) => `snap:${versionId}:`,
  tracked: (versionId) => `tracked:${versionId}`,
  alert: (versionId, day, from, to) => `alert:${versionId}:${day}:${from}-${to}`,
};

export async function getTrend(versionId, days = 14) {
  const res = await kvs.query().where('key', WhereConditions.beginsWith(keys.snapPrefix(versionId))).limit(60).getMany();
  return trendFrom((res.results || []).map((r) => r.value), days);
}

async function sendSlipAlert(projectKey, report, previous) {
  const issueKey = alertIssueKey(report);
  if (!issueKey) return { sent: false, reason: 'No ticket to attach the alert to' };
  let leadId = null;
  try {
    leadId = (await getProject(projectKey)).lead?.accountId || null;
  } catch (e) {
    leadId = null;
  }
  const message = slipMessage(report, previous);
  await notifyIssue(issueKey, { ...message, accountIds: leadId ? [leadId] : [], watchers: true });
  return { sent: true, issueKey, to: leadId ? 'project lead and watchers' : 'watchers', subject: message.subject };
}

/**
 * Records a check: today's snapshot, the latest result, and the release as tracked for the
 * hourly re-check. Sends one alert per release per day per kind of slip.
 * Never throws: a storage or email problem must not break the readiness answer.
 */
export async function recordCheck(projectKey, report) {
  const versionId = String(report.release.id);
  const snap = snapshotOf(report);
  const out = { previous: null, slipped: false, alert: null, trend: [], trendSummary: null };
  try {
    const previous = await kvs.get(keys.last(versionId));
    out.previous = previous ? { verdict: previous.verdict, score: previous.score, at: previous.at } : null;

    await Promise.all([
      kvs.set(keys.snap(versionId, snap.day), snap),
      kvs.set(keys.last(versionId), snap),
      kvs.set(keys.tracked(versionId), { projectKey, versionId, name: snap.name }),
    ]);

    if (isSlip(previous, snap)) {
      out.slipped = true;
      const dedupe = keys.alert(versionId, snap.day, previous.verdict, snap.verdict);
      if (!(await kvs.get(dedupe))) {
        try {
          out.alert = await sendSlipAlert(projectKey, report, previous);
          if (out.alert.sent) await kvs.set(dedupe, { at: snap.at });
        } catch (e) {
          out.alert = { sent: false, reason: e.message };
        }
      } else {
        out.alert = { sent: false, reason: 'Already alerted about this change today' };
      }
    }

    out.trend = await getTrend(versionId);
    out.trendSummary = trendSentence(out.trend);
  } catch (e) {
    out.error = `History not saved: ${e.message}`;
  }
  return out;
}

/** Hourly: re-check every tracked release as the app, so trends fill in and slips alert people. */
export async function recheckTracked(checkRelease) {
  return runAsApp(async () => {
    const res = await kvs.query().where('key', WhereConditions.beginsWith('tracked:')).limit(MAX_TRACKED_PER_RUN).getMany();
    const results = [];
    for (const { value } of res.results || []) {
      try {
        const report = await checkRelease({ projectKey: value.projectKey, versionId: value.versionId });
        if (report.release.released) {
          await kvs.delete(keys.tracked(value.versionId));
          results.push({ versionId: value.versionId, skipped: 'released' });
          continue;
        }
        const history = await recordCheck(value.projectKey, report);
        results.push({ versionId: value.versionId, verdict: report.verdict, score: report.score, slipped: history.slipped });
      } catch (e) {
        // A deleted or released version stops being tracked.
        if (/404|released|archived/i.test(e.message)) await kvs.delete(keys.tracked(value.versionId));
        results.push({ versionId: value.versionId, error: e.message });
      }
    }
    return results;
  });
}

export async function untrack(versionId) {
  await kvs.delete(keys.tracked(String(versionId)));
}
