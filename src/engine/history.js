// Readiness history, slip detection and the release overview. Pure functions: no storage or Jira here.

export const VERDICT_RANK = { NOT_READY: 0, AT_RISK: 1, READY: 2 };
export const VERDICT_LABEL = { READY: 'Ready', AT_RISK: 'At risk', NOT_READY: 'Not ready' };

/** A slip is any move to a worse verdict than the last one recorded. */
export function isSlip(previous, current) {
  if (!previous || !current) return false;
  const a = VERDICT_RANK[previous.verdict];
  const b = VERDICT_RANK[current.verdict];
  return a !== undefined && b !== undefined && b < a;
}

/** The compact record kept for each check: one per release per day (the latest check wins). */
export function snapshotOf(report, at = new Date().toISOString()) {
  return {
    versionId: String(report.release.id),
    name: report.release.name,
    verdict: report.verdict,
    score: report.score,
    blocking: report.findings.filter((f) => f.type === 'BLOCKING').length,
    advisory: report.findings.filter((f) => f.type !== 'BLOCKING').length,
    at,
    day: at.slice(0, 10),
  };
}

/** Sorts daily snapshots oldest first and keeps the last `days` of them. */
export function trendFrom(snapshots = [], days = 14) {
  return [...snapshots]
    .filter((s) => s && s.day && typeof s.score === 'number')
    .sort((a, b) => a.day.localeCompare(b.day))
    .slice(-days)
    .map(({ day, score, verdict }) => ({ day, score, verdict }));
}

/** One plain sentence describing how readiness moved, or null when there is nothing to compare. */
export function trendSentence(trend = []) {
  if (trend.length < 2) return null;
  const first = trend[0];
  const last = trend[trend.length - 1];
  const delta = last.score - first.score;
  const dir = delta > 0 ? `up ${delta} points` : delta < 0 ? `down ${-delta} points` : 'unchanged';
  return `Score ${dir} since ${first.day} (${first.score} to ${last.score}); verdict ${VERDICT_LABEL[first.verdict]} to ${VERDICT_LABEL[last.verdict]}.`;
}

/** Builds the email sent when a release slips. Plain text and simple HTML, links back to evidence. */
export function slipMessage(report, previous) {
  const name = report.release.name;
  const from = VERDICT_LABEL[previous.verdict];
  const to = VERDICT_LABEL[report.verdict];
  const subject = `Release Readiness: ${name} dropped from ${from} to ${to}`;
  const top = report.findings.slice(0, 5);
  const lines = top.map((f) => {
    const first = f.evidence[0];
    return `- ${f.type === 'BLOCKING' ? 'Blocking' : 'Advisory'}: ${f.message}${first ? ` (${first.label})` : ''}`;
  });
  const when = report.release.releaseDate ? ` (release date ${report.release.releaseDate})` : '';
  const textBody = [
    `${name}${when} is now ${to}, score ${report.score}/100. At the last check it was ${from}, score ${previous.score}/100.`,
    '',
    'Top findings:',
    ...lines,
    '',
    `Open the release: ${report.release.url}`,
  ].join('\n');
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const htmlBody = `<p><b>${esc(name)}</b>${esc(when)} is now <b>${esc(to)}</b>, score ${report.score}/100. ` +
    `At the last check it was ${esc(from)}, score ${previous.score}/100.</p>` +
    `<p>Top findings:</p><ul>${top.map((f) => {
      const first = f.evidence[0];
      const link = first ? ` (<a href="${esc(first.url)}">${esc(first.label)}</a>)` : '';
      return `<li>${f.type === 'BLOCKING' ? 'Blocking' : 'Advisory'}: ${esc(f.message)}${link}</li>`;
    }).join('')}</ul><p><a href="${esc(report.release.url)}">Open the release</a></p>`;
  return { subject, textBody, htmlBody };
}

/** The issue to attach the notification to: the first blocking ticket, else any ticket with a finding. */
export function alertIssueKey(report) {
  const keyOf = (e) => (e?.label || '').split(' ')[0];
  const ordered = [...report.findings].sort((a, b) => (a.type === 'BLOCKING' ? -1 : 0) - (b.type === 'BLOCKING' ? -1 : 0));
  for (const f of ordered) {
    for (const e of f.evidence) {
      const k = keyOf(e);
      if (/^[A-Z][A-Z0-9_]+-\d+$/.test(k)) return k;
    }
  }
  const t = (report.tickets || [])[0];
  return t ? t.key : null;
}

/** One row of the upcoming-releases overview. */
export function overviewRow(report) {
  const blocking = report.findings.filter((f) => f.type === 'BLOCKING');
  const worst = blocking[0] || report.findings[0];
  return {
    versionId: String(report.release.id),
    name: report.release.name,
    releaseDate: report.release.releaseDate,
    daysToRelease: report.release.daysToRelease,
    verdict: report.verdict,
    score: report.score,
    blocking: blocking.length,
    advisory: report.findings.length - blocking.length,
    done: report.summary.done,
    total: report.summary.total,
    topIssue: worst ? worst.message : null,
    topLink: worst?.evidence?.[0]?.url || null,
    url: report.release.url,
  };
}

/** Orders overview rows: worst verdict first, then soonest release date. */
export function sortOverview(rows) {
  return [...rows].sort((a, b) => {
    const v = VERDICT_RANK[a.verdict] - VERDICT_RANK[b.verdict];
    if (v !== 0) return v;
    return (a.releaseDate || '9999').localeCompare(b.releaseDate || '9999');
  });
}
