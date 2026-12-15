import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isSlip, snapshotOf, trendFrom, trendSentence, slipMessage, alertIssueKey, overviewRow, sortOverview,
} from '../src/engine/history.js';

function report(overrides = {}) {
  return {
    release: { id: '10000', name: 'Mortgages 4.2', releaseDate: '2026-12-19', daysToRelease: 4, url: 'https://demo.atlassian.net/projects/MORT/versions/10000' },
    verdict: 'NOT_READY',
    score: 70,
    summary: { done: 6, total: 12 },
    findings: [
      { check: 'TICKET_NOT_DONE', type: 'ADVISORY', penalty: 10, message: 'Ticket is not done (2 tickets)', evidence: [{ label: 'MORT-8 Remortgage journey', url: 'https://demo/browse/MORT-8' }] },
      { check: 'CRITICAL_BUG_OPEN', type: 'BLOCKING', penalty: 0, message: 'Critical bug is still open', evidence: [{ label: 'MORT-7 Offer letter <PDF>', url: 'https://demo/browse/MORT-7' }] },
    ],
    tickets: [{ key: 'MORT-1' }],
    ...overrides,
  };
}

test('slip: only a move to a worse verdict counts', () => {
  assert.equal(isSlip({ verdict: 'READY' }, { verdict: 'AT_RISK' }), true);
  assert.equal(isSlip({ verdict: 'AT_RISK' }, { verdict: 'NOT_READY' }), true);
  assert.equal(isSlip({ verdict: 'NOT_READY' }, { verdict: 'READY' }), false);
  assert.equal(isSlip({ verdict: 'READY' }, { verdict: 'READY' }), false);
  assert.equal(isSlip(null, { verdict: 'NOT_READY' }), false, 'first check is never a slip');
});

test('snapshot counts blocking and advisory findings and keys by day', () => {
  const s = snapshotOf(report(), '2026-12-15T10:20:00.000Z');
  assert.deepEqual(
    { verdict: s.verdict, score: s.score, blocking: s.blocking, advisory: s.advisory, day: s.day, versionId: s.versionId },
    { verdict: 'NOT_READY', score: 70, blocking: 1, advisory: 1, day: '2026-12-15', versionId: '10000' },
  );
});

test('trend: oldest first, limited, and a plain sentence', () => {
  const t = trendFrom([
    { day: '2026-12-17', score: 91, verdict: 'READY' },
    { day: '2026-12-15', score: 62, verdict: 'NOT_READY' },
    { day: '2026-12-16', score: 80, verdict: 'AT_RISK' },
    null,
  ]);
  assert.deepEqual(t.map((p) => p.day), ['2026-12-15', '2026-12-16', '2026-12-17']);
  assert.equal(trendSentence(t), 'Score up 29 points since 2026-12-15 (62 to 91); verdict Not ready to Ready.');
  assert.equal(trendSentence(t.slice(0, 1)), null);
  assert.equal(trendFrom(t, 2).length, 2);
});

test('slip email names both verdicts, links evidence and escapes HTML', () => {
  const m = slipMessage(report(), { verdict: 'READY', score: 95 });
  assert.equal(m.subject, 'Release Readiness: Mortgages 4.2 dropped from Ready to Not ready');
  assert.match(m.textBody, /score 70\/100.*was Ready, score 95\/100/s);
  assert.match(m.htmlBody, /&lt;PDF&gt;/);
  assert.match(m.htmlBody, /href="https:\/\/demo\/browse\/MORT-7"/);
});

test('alert goes on the first blocking ticket', () => {
  assert.equal(alertIssueKey(report()), 'MORT-7');
  assert.equal(alertIssueKey(report({ findings: [] })), 'MORT-1');
});

test('overview rows sort worst verdict first, then soonest date', () => {
  const rows = [
    overviewRow(report({ release: { id: '3', name: '4.3', releaseDate: '2027-01-03', daysToRelease: 19 }, verdict: 'AT_RISK', score: 80, findings: [] })),
    overviewRow(report({ release: { id: '1', name: '4.2.1', releaseDate: '2026-12-17', daysToRelease: 2 }, verdict: 'READY', score: 100, findings: [] })),
    overviewRow(report()),
  ];
  assert.deepEqual(sortOverview(rows).map((r) => r.name), ['Mortgages 4.2', '4.3', '4.2.1']);
  const top = overviewRow(report());
  assert.equal(top.topIssue, 'Critical bug is still open');
  assert.equal(top.blocking, 1);
});
