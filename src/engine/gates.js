// Release gates: regression, backout and volumetric testing tickets in the release.
// Pure functions: the Jira data (comments, links, attachments) is fetched elsewhere.
import { toDay } from './dates.js';

export const GATE_TYPES = {
  regression: { label: 'gate-regression', title: 'Regression testing', approverHint: 'QA lead' },
  backout: { label: 'gate-backout', title: 'Backout / rollback rehearsal', approverHint: 'Release manager' },
  volumetric: { label: 'gate-volumetric', title: 'Volumetric / performance testing', approverHint: 'Performance lead' },
};

export const DEFAULT_GATE_CONFIG = {
  // Which gates each release type needs. The type comes from a tag in the
  // Jira version description, e.g. "[hotfix]"; anything else is "standard".
  requiredGates: {
    standard: ['regression', 'backout', 'volumetric'],
    hotfix: ['regression', 'backout'],
  },
  // Optional: accountIds allowed to sign off each gate. Empty means anyone.
  approvers: { regression: [], backout: [], volumetric: [] },
  signOffPattern: /\bsigned[\s-]?off\b/i,
};

/** Jira timestamps look like 2026-12-10T09:12:33.000+0000; make them sortable instants (ms). */
export function toInstant(value) {
  if (!value) return null;
  const s = String(value).replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const ms = Date.parse(s.length === 10 ? `${s}T00:00:00Z` : s);
  return Number.isNaN(ms) ? null : ms;
}

export function releaseType(description = '') {
  const m = String(description).match(/\[(hotfix|minor|major|standard)\]/i);
  if (!m) return 'standard';
  return m[1].toLowerCase() === 'hotfix' ? 'hotfix' : 'standard';
}

/** Returns the gate type for an issue, or null if it is not a gate ticket. */
export function gateTypeOf(issue) {
  const labels = (issue.labels || []).map((l) => l.toLowerCase());
  for (const [type, def] of Object.entries(GATE_TYPES)) {
    if (labels.includes(def.label)) return type;
  }
  return null;
}

/** Flattens Atlassian Document Format to plain text. */
export function adfText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  return (node.content || []).map(adfText).join(' ');
}

/**
 * Latest sign-off comment on a gate, honouring the approver list when one is set.
 * @param {Array} comments Jira comments (author, created, body ADF or string)
 */
export function findSignOff(comments = [], approvers = [], pattern = DEFAULT_GATE_CONFIG.signOffPattern) {
  let best = null;
  for (const c of comments) {
    if (!pattern.test(adfText(c.body))) continue;
    const accountId = c.author?.accountId || null;
    if (approvers.length && !approvers.includes(accountId)) continue;
    const at = toInstant(c.created);
    if (!best || at > best.at) best = { by: c.author?.displayName || 'Unknown', accountId, at, day: toDay(c.created) };
  }
  return best;
}

/**
 * Evaluates the release gates.
 * @param {object} input
 * @param {Array} input.gateIssues   normalised issues labelled gate-*
 * @param {Object<string, {comments: Array, remoteLinks: Array}>} input.gateDetails  by issue key
 * @param {number|null} input.lastCodeChangeAt  ms of the latest code change in the release
 * @param {string} input.releaseType  'standard' | 'hotfix'
 * @returns {{gates: Array, buckets: Object<string, Array>, required: string[]}}
 */
export function evaluateGates({ gateIssues = [], gateDetails = {}, lastCodeChangeAt = null, releaseType: type = 'standard' }, config = DEFAULT_GATE_CONFIG) {
  const required = config.requiredGates[type] || config.requiredGates.standard;
  const buckets = { GATE_MISSING: [], GATE_NOT_DONE: [], GATE_NO_EVIDENCE: [], GATE_NO_SIGNOFF: [], GATE_EVIDENCE_STALE: [] };
  const gates = [];

  for (const type of Object.keys(GATE_TYPES)) {
    const def = GATE_TYPES[type];
    const isRequired = required.includes(type);
    const issues = gateIssues.filter((i) => gateTypeOf(i) === type);

    if (issues.length === 0) {
      if (isRequired) {
        buckets.GATE_MISSING.push({ label: def.title, note: `no ticket labelled ${def.label} in this release` });
        gates.push({ type, title: def.title, required: true, state: 'MISSING', reasons: [`No ticket labelled ${def.label}`] });
      }
      continue;
    }

    // If a team has more than one ticket for a gate, every one of them must pass.
    for (const issue of issues) {
      const details = gateDetails[issue.key] || {};
      const evidence = [
        ...(issue.attachments || []).map((a) => ({ kind: 'file', name: a.filename, at: toInstant(a.created) })),
        ...(details.remoteLinks || []).map((l) => ({ kind: 'link', name: l.object?.title || l.object?.url || 'link', url: l.object?.url, at: null })),
      ];
      const signOff = findSignOff(details.comments, config.approvers[type] || [], config.signOffPattern);
      const doneAt = toInstant(issue.resolutionDate);
      // When the evidence has its own date (an uploaded report) use it; otherwise the sign-off, then Done.
      const datedEvidence = evidence.map((e) => e.at).filter(Boolean);
      const evidenceAt = datedEvidence.length ? Math.max(...datedEvidence) : (signOff?.at ?? doneAt);

      const ref = { label: `${issue.key} ${issue.summary}`.trim(), url: issue.url, owner: issue.assignee, status: issue.status };
      const reasons = [];
      let state = 'PASSED';

      if (!isRequired) {
        state = 'OPTIONAL';
      } else if (issue.statusCategory !== 'done') {
        state = 'NOT_DONE';
        reasons.push(`Status is ${issue.status}`);
        buckets.GATE_NOT_DONE.push({ ...ref, note: `${def.title} not finished (${issue.status})` });
      } else {
        if (evidence.length === 0) {
          state = 'FAILED';
          reasons.push('No evidence attached (report file or link)');
          buckets.GATE_NO_EVIDENCE.push({ ...ref, note: `${def.title}: attach a test report or link the results page` });
        }
        if (!signOff) {
          state = 'FAILED';
          const who = (config.approvers[type] || []).length ? 'an approved signer' : `e.g. the ${def.approverHint}`;
          reasons.push(`No sign-off comment from ${who}`);
          buckets.GATE_NO_SIGNOFF.push({ ...ref, note: `${def.title}: needs a "Signed off" comment from ${who}` });
        }
        if (evidence.length && lastCodeChangeAt && evidenceAt && evidenceAt < lastCodeChangeAt) {
          if (state === 'PASSED') state = 'STALE';
          const ev = new Date(evidenceAt).toISOString().slice(0, 19).replace('T', ' ');
          const code = new Date(lastCodeChangeAt).toISOString().slice(0, 19).replace('T', ' ');
          reasons.push(`Evidence (${ev} UTC) is older than the last code change (${code} UTC)`);
          buckets.GATE_EVIDENCE_STALE.push({ ...ref, note: `${def.title} evidence from ${ev} UTC predates code changed at ${code} UTC; re-run it` });
        }
      }

      gates.push({
        type,
        title: def.title,
        required: isRequired,
        key: issue.key,
        url: issue.url,
        status: issue.status,
        state,
        reasons,
        evidence: evidence.map(({ kind, name, url }) => ({ kind, name, ...(url ? { url } : {}) })),
        signedOffBy: signOff?.by || null,
        evidenceAt: evidenceAt ? new Date(evidenceAt).toISOString() : null,
      });
    }
  }

  return { gates, buckets, required };
}

/** Latest Done time of non-gate tickets: a stand-in for "last merge" until PR data is wired in. */
export function lastCodeChange(issues = []) {
  let latest = null;
  for (const i of issues) {
    if (gateTypeOf(i) || i.statusCategory !== 'done') continue;
    const at = toInstant(i.resolutionDate);
    if (at && (!latest || at > latest)) latest = at;
  }
  return latest;
}
