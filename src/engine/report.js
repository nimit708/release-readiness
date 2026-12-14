// Builds the readiness report from already-fetched data. Pure: easy to unit test.
import { calendarDaysBetween } from './dates.js';
import { classifyIssue, isCriticalBug, staleCheck } from './tickets.js';
import { score, DEFAULT_CONFIG } from './score.js';
import { evaluateGates, gateTypeOf, lastCodeChange, releaseType, DEFAULT_GATE_CONFIG } from './gates.js';

function evidenceFor(issue, note) {
  return {
    label: `${issue.key} ${issue.summary}`.trim(),
    url: issue.url,
    owner: issue.assignee,
    status: issue.status,
    ...(note ? { note } : {}),
  };
}

/**
 * @param {object} input
 * @param {{id: string, name: string, releaseDate: string|null}} input.release
 * @param {Array} input.issues          normalised issues currently in the release
 * @param {Array} input.deferredIssues  normalised issues moved out of the release
 * @param {Object<string, string|null>} input.statusSince  issue key -> day of last status change
 * @param {Object<string, string>} input.createdDays      issue key -> created day
 * @param {Object<string, {comments: Array, remoteLinks: Array}>} [input.gateDetails]  gate key -> comments and links
 * @param {string} input.today  YYYY-MM-DD
 */
export function buildReport(
  { release, issues: allIssues, deferredIssues = [], statusSince = {}, createdDays = {}, gateDetails = {}, today },
  config = DEFAULT_CONFIG,
  gateConfig = DEFAULT_GATE_CONFIG,
) {
  // Gate tickets are judged by the gate rules, not as ordinary work.
  const gateIssues = allIssues.filter((i) => gateTypeOf(i));
  const issues = allIssues.filter((i) => !gateTypeOf(i));
  const type = releaseType(release.description);
  const lastCodeChangeAt = lastCodeChange(issues);
  const gateResult = evaluateGates({ gateIssues, gateDetails, lastCodeChangeAt, releaseType: type }, gateConfig);
  // A missing gate has no ticket to link to, so point at the release itself.
  gateResult.buckets.GATE_MISSING = gateResult.buckets.GATE_MISSING.map((e) => ({ ...e, url: e.url || release.url, owner: e.owner || 'Release manager' }));

  const daysToRelease = release.releaseDate ? calendarDaysBetween(today, release.releaseDate) : null;
  const summary = { total: 0, done: 0, inProgress: 0, notStarted: 0, blocked: 0, openBugs: 0, overdue: 0, deferred: 0, stale: 0 };
  const buckets = {
    BLOCKED_TICKET: [],
    CRITICAL_BUG_OPEN: [],
    BUG_OPEN: [],
    TICKET_NOT_DONE: [],
    TICKET_STALE: [],
    TICKET_OVERDUE: [],
  };
  const tickets = [];

  for (const issue of issues) {
    const cls = classifyIssue(issue, { today });
    let stale = null;
    if (cls !== 'done' && cls !== 'deferred') {
      stale = staleCheck(issue, {
        today,
        daysToRelease: daysToRelease ?? 30,
        statusSince: statusSince[issue.key],
        createdDay: createdDays[issue.key],
      });
    }
    tickets.push({ key: issue.key, summary: issue.summary, url: issue.url, status: issue.status, owner: issue.assignee, class: cls, stale: stale?.stale || false });

    if (cls === 'deferred') { summary.deferred += 1; continue; }
    summary.total += 1;
    if (cls === 'done') { summary.done += 1; continue; }

    if (cls === 'blocked') {
      summary.blocked += 1;
      const by = issue.blockedBy.filter((b) => !b.done).map((b) => b.key);
      buckets.BLOCKED_TICKET.push(evidenceFor(issue, by.length ? `blocked by ${by.join(', ')}` : `status ${issue.status}`));
    } else if (cls === 'openBug') {
      summary.openBugs += 1;
      (isCriticalBug(issue) ? buckets.CRITICAL_BUG_OPEN : buckets.BUG_OPEN).push(evidenceFor(issue, `priority ${issue.priority || 'none'}`));
    } else if (cls === 'overdue') {
      summary.overdue += 1;
      buckets.TICKET_OVERDUE.push(evidenceFor(issue, `due ${issue.dueDate}`));
    } else {
      summary[cls] += 1;
      buckets.TICKET_NOT_DONE.push(evidenceFor(issue));
    }

    if (stale?.stale) {
      summary.stale += 1;
      const parts = [];
      if (stale.quiet) parts.push(`no update for ${stale.daysQuiet} working days`);
      if (stale.stuck) parts.push(`in ${issue.status} for ${stale.daysStuck} working days`);
      buckets.TICKET_STALE.push(evidenceFor(issue, parts.join('; ')));
    }
  }

  for (const issue of deferredIssues) {
    summary.deferred += 1;
    tickets.push({ key: issue.key, summary: issue.summary, url: issue.url, status: issue.status, owner: issue.assignee, class: 'deferred', stale: false });
  }

  const rawFindings = Object.entries({ ...buckets, ...gateResult.buckets }).map(([check, evidence]) => ({ check, evidence }));
  const result = score(rawFindings, config);

  return {
    release: { ...release, daysToRelease, type },
    ...result,
    summary,
    gates: gateResult.gates,
    lastCodeChangeAt: lastCodeChangeAt ? new Date(lastCodeChangeAt).toISOString() : null,
    tickets,
    notYetChecked: ['Pull requests and deployments (last code change is taken from the latest ticket moved to Done)'],
    checkedAt: new Date().toISOString(),
  };
}
