import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workingDaysBetween, calendarDaysBetween } from '../src/engine/dates.js';
import { resolveScope } from '../src/engine/scope.js';
import { normaliseIssue, classifyIssue, staleCheck, staleThreshold, lastStatusChange } from '../src/engine/tickets.js';
import { buildReport } from '../src/engine/report.js';
import { DEFAULT_CONFIG } from '../src/engine/score.js';
import { evaluateGates, releaseType, toInstant, findSignOff, lastCodeChange, DEFAULT_GATE_CONFIG } from '../src/engine/gates.js';

// Ticket-only tests switch gates off so they test one thing at a time.
const NO_GATES = { ...DEFAULT_GATE_CONFIG, requiredGates: { standard: [], hotfix: [] } };

const BASE = 'https://demo.atlassian.net';

function raw(key, overrides = {}) {
  return {
    key,
    fields: {
      summary: `Summary ${key}`,
      status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
      issuetype: { name: 'Story' },
      priority: { name: 'Medium' },
      assignee: { displayName: 'Asha', accountId: 'a1' },
      duedate: null,
      resolution: null,
      labels: [],
      updated: '2026-12-09T10:00:00.000+0000',
      created: '2026-11-20T10:00:00.000+0000',
      issuelinks: [],
      ...overrides,
    },
  };
}

test('working days skip weekends', () => {
  // Fri 4 Dec 2026 -> Mon 7 Dec 2026 is one working day.
  assert.equal(workingDaysBetween('2026-12-04', '2026-12-07'), 1);
  assert.equal(workingDaysBetween('2026-12-07', '2026-12-07'), 0);
  assert.equal(workingDaysBetween('2026-11-30', '2026-12-11'), 9);
  assert.equal(calendarDaysBetween('2026-12-10', '2026-12-15'), 5);
});

test('scope: date match, name match, multiple matches, and next-release default', () => {
  const versions = [
    { id: 1, name: 'Mortgages 4.1', releaseDate: '2026-12-01', released: true },
    { id: 2, name: 'Mortgages 4.2', releaseDate: '2026-12-15', released: false },
    { id: 3, name: 'Payments 7.0', releaseDate: '2026-12-15', released: false },
    { id: 4, name: 'Mortgages 4.3', releaseDate: '2027-01-12', released: false },
  ];
  const today = '2026-12-10';
  assert.deepEqual(resolveScope(versions, { releaseDate: '2026-12-15', today }).matches.map((v) => v.id), ['2', '3']);
  assert.deepEqual(resolveScope(versions, { releaseName: 'mortgages 4.2', today }).matches.map((v) => v.id), ['2']);
  assert.deepEqual(resolveScope(versions, { releaseName: 'Mortgages', releaseDate: '2027-01-12', today }).matches.map((v) => v.id), ['4']);
  assert.deepEqual(resolveScope(versions, { today }).matches.map((v) => v.id), ['2']);
  assert.equal(resolveScope(versions, { releaseDate: '2026-12-01', today }).matches.length, 0, 'released versions are ignored');
});

test('classification order', () => {
  const today = '2026-12-10';
  const done = normaliseIssue(raw('A-1', { status: { name: 'Done', statusCategory: { key: 'done' } } }), BASE);
  const wontDo = normaliseIssue(raw('A-2', { status: { name: 'Done', statusCategory: { key: 'done' } }, resolution: { name: "Won't Do" } }), BASE);
  const blockedByLink = normaliseIssue(raw('A-3', {
    issuelinks: [{ type: { inward: 'is blocked by' }, inwardIssue: { key: 'A-99', fields: { status: { statusCategory: { key: 'indeterminate' } } } } }],
  }), BASE);
  const bug = normaliseIssue(raw('A-4', { issuetype: { name: 'Bug' } }), BASE);
  const overdue = normaliseIssue(raw('A-5', { duedate: '2026-12-08' }), BASE);
  const todo = normaliseIssue(raw('A-6', { status: { name: 'To Do', statusCategory: { key: 'new' } } }), BASE);
  assert.equal(classifyIssue(done, { today }), 'done');
  assert.equal(classifyIssue(wontDo, { today }), 'deferred');
  assert.equal(classifyIssue(blockedByLink, { today }), 'blocked');
  assert.equal(classifyIssue(bug, { today }), 'openBug');
  assert.equal(classifyIssue(overdue, { today }), 'overdue');
  assert.equal(classifyIssue(normaliseIssue(raw('A-7'), BASE), { today }), 'inProgress');
  assert.equal(classifyIssue(todo, { today }), 'notStarted');
});

test('stale: quiet or stuck, threshold shrinks near release', () => {
  assert.equal(staleThreshold(20), 10);
  assert.equal(staleThreshold(10), 5);
  assert.equal(staleThreshold(3), 2);
  const today = '2026-12-10';
  const busyButStuck = normaliseIssue(raw('B-1', { updated: '2026-12-10T08:00:00.000+0000' }), BASE);
  const r = staleCheck(busyButStuck, { today, daysToRelease: 5, statusSince: '2026-12-03' });
  assert.equal(r.quiet, false);
  assert.equal(r.stuck, true);
  assert.equal(r.stale, true);
  const fresh = staleCheck(busyButStuck, { today, daysToRelease: 5, statusSince: '2026-12-09' });
  assert.equal(fresh.stale, false);
  assert.equal(lastStatusChange([
    { created: '2026-12-01T09:00:00.000+0000', items: [{ field: 'status' }] },
    { created: '2026-12-05T09:00:00.000+0000', items: [{ field: 'summary' }] },
    { created: '2026-12-03T09:00:00.000+0000', items: [{ field: 'status' }] },
  ]), '2026-12-03');
});

test('report: blocking finding makes release Not ready; advisory lowers score', () => {
  const today = '2026-12-10';
  const release = { id: '2', name: 'Mortgages 4.2', releaseDate: '2026-12-15' };
  const issues = [
    raw('M-1', { status: { name: 'Done', statusCategory: { key: 'done' } } }),
    raw('M-2', { status: { name: 'Done', statusCategory: { key: 'done' } } }),
    raw('M-3'),
    raw('M-4', { issuetype: { name: 'Bug' }, priority: { name: 'Highest' } }),
  ].map((r) => normaliseIssue(r, BASE));

  const report = buildReport({ release, issues, statusSince: { 'M-3': '2026-12-09', 'M-4': '2026-12-09' }, today }, DEFAULT_CONFIG, NO_GATES);
  assert.equal(report.verdict, 'NOT_READY');
  assert.equal(report.findings[0].check, 'CRITICAL_BUG_OPEN');
  assert.equal(report.summary.done, 2);
  assert.equal(report.summary.total, 4);
  assert.equal(report.release.daysToRelease, 5);

  const noBug = buildReport({ release, issues: issues.slice(0, 3), statusSince: { 'M-3': '2026-12-09' }, today }, DEFAULT_CONFIG, NO_GATES);
  assert.equal(noBug.verdict, 'READY', '1 ticket in progress costs 5 points: 95 >= 85');
  assert.equal(noBug.score, 95);

  const stale = buildReport({ release, issues: issues.slice(0, 3), statusSince: { 'M-3': '2026-12-01' }, today }, DEFAULT_CONFIG, NO_GATES);
  assert.equal(stale.score, 90);
  assert.ok(stale.findings.some((f) => f.check === 'TICKET_STALE' && f.evidence[0].url === `${BASE}/browse/M-3`));
});

test('report: many open tickets push the release to At risk', () => {
  const today = '2026-12-10';
  const release = { id: '2', name: 'R', releaseDate: '2026-12-15' };
  const issues = ['X-1', 'X-2', 'X-3', 'X-4'].map((k) => normaliseIssue(raw(k), BASE));
  const statusSince = Object.fromEntries(issues.map((i) => [i.key, '2026-12-09']));
  const report = buildReport({ release, issues, statusSince, today }, DEFAULT_CONFIG, NO_GATES);
  assert.equal(report.score, 80);
  assert.equal(report.verdict, 'AT_RISK');
});

// ---------- Test gates ----------

const done = (extra = {}) => ({ status: { name: 'Done', statusCategory: { key: 'done' } }, ...extra });
const comment = (text, at, who = 'Priya (QA)', accountId = 'qa1') => ({
  author: { displayName: who, accountId },
  created: at,
  body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
});
function gate(key, label, fields = {}) {
  return normaliseIssue(raw(key, { labels: [label], issuetype: { name: 'Task' }, ...fields }), BASE);
}

test('gates: release type and timestamp parsing', () => {
  assert.equal(releaseType('Emergency fix [hotfix]'), 'hotfix');
  assert.equal(releaseType('Demo release [minor]'), 'standard');
  assert.equal(releaseType(''), 'standard');
  assert.equal(toInstant('2026-12-10T09:00:00.000+0000'), Date.UTC(2026, 11, 10, 9));
  assert.equal(toInstant('2026-12-10T10:00:00.000+0100'), Date.UTC(2026, 11, 10, 9));
});

test('gates: sign-off needs the words and, when set, an approved signer', () => {
  const comments = [comment('Looks fine', '2026-12-08T10:00:00.000+0000'), comment('Regression signed off', '2026-12-09T10:00:00.000+0000')];
  assert.equal(findSignOff(comments).by, 'Priya (QA)');
  assert.equal(findSignOff([comment('Signed-off by QA', '2026-12-09T10:00:00.000+0000')]).by, 'Priya (QA)');
  assert.equal(findSignOff([comment('not ready to sign yet', '2026-12-09T10:00:00.000+0000')]), null);
  assert.equal(findSignOff(comments, ['someone-else']), null);
});

test('gates: pass, missing, not done, no evidence, no sign-off, stale evidence', () => {
  const att = (created) => ({ attachment: [{ filename: 'report.html', created }] });
  const reg = gate('G-1', 'gate-regression', done({ resolutiondate: '2026-12-08T12:00:00.000+0000', ...att('2026-12-08T11:00:00.000+0000') }));
  const back = gate('G-2', 'gate-backout', done({ resolutiondate: '2026-12-09T12:00:00.000+0000' }));
  const details = {
    'G-1': { comments: [comment('Signed off', '2026-12-08T12:00:00.000+0000')], remoteLinks: [] },
    'G-2': { comments: [], remoteLinks: [{ object: { title: 'Backout runbook', url: 'https://wiki/backout' } }] },
  };

  // Code last changed before the regression evidence: regression passes.
  let r = evaluateGates({ gateIssues: [reg, back], gateDetails: details, lastCodeChangeAt: Date.UTC(2026, 11, 7) });
  const byType = Object.fromEntries(r.gates.map((g) => [g.type, g]));
  assert.equal(byType.regression.state, 'PASSED');
  assert.equal(byType.backout.state, 'FAILED');
  assert.equal(byType.volumetric.state, 'MISSING');
  assert.equal(r.buckets.GATE_NO_SIGNOFF.length, 1);
  assert.equal(r.buckets.GATE_NO_EVIDENCE.length, 0);
  assert.equal(r.buckets.GATE_MISSING.length, 1);

  // Code changed after the regression run: evidence is stale.
  r = evaluateGates({ gateIssues: [reg], gateDetails: details, lastCodeChangeAt: Date.UTC(2026, 11, 9), releaseType: 'hotfix' });
  assert.equal(r.gates.find((g) => g.type === 'regression').state, 'STALE');
  assert.equal(r.buckets.GATE_EVIDENCE_STALE.length, 1);
  assert.ok(!r.gates.some((g) => g.type === 'volumetric'), 'hotfix does not need volumetric');

  // Not done: one finding only, no pile-on.
  const open = gate('G-3', 'gate-volumetric', { status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } });
  r = evaluateGates({ gateIssues: [open], gateDetails: {} });
  assert.equal(r.gates.find((g) => g.type === 'volumetric').state, 'NOT_DONE');
  assert.equal(r.buckets.GATE_NO_EVIDENCE.length, 0);
});

test('report: gates are scored and kept out of the ticket counts', () => {
  const today = '2026-12-10';
  const release = { id: '2', name: 'Mortgages 4.2', releaseDate: '2026-12-15', description: '[hotfix]' };
  const work = normaliseIssue(raw('M-1', done({ resolutiondate: '2026-12-09T15:00:00.000+0000' })), BASE);
  const reg = gate('G-1', 'gate-regression', done({
    resolutiondate: '2026-12-08T12:00:00.000+0000',
    attachment: [{ filename: 'regression.html', created: '2026-12-08T11:00:00.000+0000' }],
  }));
  const back = gate('G-2', 'gate-backout', done({ resolutiondate: '2026-12-09T16:00:00.000+0000' }));
  const gateDetails = {
    'G-1': { comments: [comment('Signed off', '2026-12-08T12:00:00.000+0000')] },
    'G-2': { comments: [comment('Signed off', '2026-12-09T16:00:00.000+0000', 'Ravi (RM)', 'rm1')], remoteLinks: [{ object: { title: 'Backout runbook', url: 'https://wiki/b' } }] },
  };
  assert.equal(lastCodeChange([work, reg, back]), toInstant('2026-12-09T15:00:00.000+0000'));

  const report = buildReport({ release, issues: [work, reg, back], gateDetails, today });
  assert.equal(report.release.type, 'hotfix');
  assert.equal(report.summary.total, 1, 'gate tickets are not counted as work');
  assert.equal(report.gates.length, 2);
  assert.equal(report.verdict, 'AT_RISK', 'stale regression evidence costs 20 points: 80 < 85');
  assert.equal(report.score, 80);
  assert.equal(report.findings[0].check, 'GATE_EVIDENCE_STALE');
  assert.equal(report.findings[0].evidence[0].url, `${BASE}/browse/G-1`);
});

test('blocking findings cost points too, so Not ready never shows a high score', async () => {
  const { score } = await import('../src/engine/score.js');
  const r = score([
    { check: 'GATE_NOT_DONE', evidence: [{ label: 'G-1', url: 'u' }] },
    { check: 'TICKET_NOT_DONE', evidence: [{ label: 'T-1', url: 'u' }] },
  ]);
  assert.equal(r.verdict, 'NOT_READY');
  assert.equal(r.score, 70);
  assert.equal(r.findings[0].penalty, 25);
});
