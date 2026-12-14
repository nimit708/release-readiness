// Ticket classification and stale detection. Pure functions: no Jira calls here.
import { toDay, workingDaysBetween } from './dates.js';

export const TICKET_CLASSES = ['deferred', 'done', 'blocked', 'openBug', 'overdue', 'inProgress', 'notStarted'];

const CRITICAL_PRIORITIES = new Set(['highest', 'blocker', 'critical']);
const DEFERRED_RESOLUTIONS = new Set(["won't do", 'wont do', "won't fix", 'deferred']);

/** Flattens a raw Jira issue into the fields the engine uses. */
export function normaliseIssue(raw, baseUrl) {
  const f = raw.fields || {};
  const links = (f.issuelinks || [])
    .filter((l) => l.inwardIssue && /blocked by/i.test(l.type?.inward || ''))
    .map((l) => ({
      key: l.inwardIssue.key,
      done: l.inwardIssue.fields?.status?.statusCategory?.key === 'done',
    }));
  return {
    key: raw.key,
    url: `${baseUrl}/browse/${raw.key}`,
    summary: f.summary || '',
    type: f.issuetype?.name || '',
    status: f.status?.name || '',
    statusCategory: f.status?.statusCategory?.key || 'new', // new | indeterminate | done
    priority: f.priority?.name || '',
    assignee: f.assignee?.displayName || 'Unassigned',
    assigneeAccountId: f.assignee?.accountId || null,
    dueDate: f.duedate ? toDay(f.duedate) : null,
    resolution: f.resolution?.name || null,
    resolutionDate: f.resolutiondate || null,
    attachments: (f.attachment || []).map((a) => ({ filename: a.filename, created: a.created })),
    labels: f.labels || [],
    updated: f.updated ? toDay(f.updated) : null,
    blockedBy: links,
  };
}

export function isCriticalBug(issue) {
  return /bug/i.test(issue.type) && CRITICAL_PRIORITIES.has(issue.priority.toLowerCase());
}

/**
 * Puts a ticket in exactly one class, checked in order.
 * `deferred` is set by the caller for tickets moved out of the release.
 */
export function classifyIssue(issue, { today, deferred = false }) {
  if (deferred) return 'deferred';
  if (issue.resolution && DEFERRED_RESOLUTIONS.has(issue.resolution.toLowerCase())) return 'deferred';
  if (issue.statusCategory === 'done') return 'done';
  const blocked =
    /block/i.test(issue.status) ||
    issue.labels.some((l) => l.toLowerCase() === 'blocked') ||
    issue.blockedBy.some((b) => !b.done);
  if (blocked) return 'blocked';
  if (/bug/i.test(issue.type)) return 'openBug';
  if (issue.dueDate && issue.dueDate < today) return 'overdue';
  if (issue.statusCategory === 'indeterminate') return 'inProgress';
  return 'notStarted';
}

/** Working days a ticket may go quiet or stuck before it counts as stale. */
export function staleThreshold(daysToRelease) {
  if (daysToRelease > 15) return 10;
  if (daysToRelease > 5) return 5;
  return 2;
}

/**
 * Last time the status changed, from Jira changelog histories (any order).
 * Returns a YYYY-MM-DD day, or null if the status never changed.
 */
export function lastStatusChange(histories = []) {
  let latest = null;
  for (const h of histories) {
    if ((h.items || []).some((i) => i.field === 'status')) {
      const day = toDay(h.created);
      if (!latest || day > latest) latest = day;
    }
  }
  return latest;
}

/**
 * Stale check for a ticket that is not done.
 * quiet = no update at all for N working days; stuck = same status for N working days.
 */
export function staleCheck(issue, { today, daysToRelease, statusSince, createdDay }) {
  const threshold = staleThreshold(daysToRelease);
  const daysQuiet = issue.updated ? workingDaysBetween(issue.updated, today) : 0;
  const since = statusSince || createdDay || issue.updated;
  const daysStuck = since ? workingDaysBetween(since, today) : 0;
  const quiet = daysQuiet >= threshold;
  const stuck = issue.statusCategory === 'indeterminate' && daysStuck >= threshold;
  return { stale: quiet || stuck, quiet, stuck, daysQuiet, daysStuck, threshold };
}
