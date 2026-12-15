// Deterministic scoring. The verdict is computed here, never by the LLM.

export const DEFAULT_CONFIG = {
  configVersion: 3,
  threshold: 85,
  checks: {
    BLOCKED_TICKET: { type: 'BLOCKING', penalty: 25, message: 'Ticket is blocked' },
    CRITICAL_BUG_OPEN: { type: 'BLOCKING', penalty: 25, message: 'Critical bug is still open' },
    BUG_OPEN: { type: 'ADVISORY', penalty: 5, message: 'Bug is still open' },
    TICKET_NOT_DONE: { type: 'ADVISORY', penalty: 5, message: 'Ticket is not done' },
    TICKET_STALE: { type: 'ADVISORY', penalty: 5, message: 'Ticket has gone stale' },
    TICKET_OVERDUE: { type: 'ADVISORY', penalty: 5, message: 'Ticket is past its due date' },
    GATE_MISSING: { type: 'BLOCKING', penalty: 25, message: 'Required test gate has no ticket', unit: 'gates' },
    GATE_NOT_DONE: { type: 'BLOCKING', penalty: 25, message: 'Test gate is not finished', unit: 'gates' },
    GATE_NO_EVIDENCE: { type: 'BLOCKING', penalty: 25, message: 'Test gate has no evidence', unit: 'gates' },
    GATE_NO_SIGNOFF: { type: 'BLOCKING', penalty: 25, message: 'Test gate is not signed off', unit: 'gates' },
    GATE_EVIDENCE_STALE: { type: 'ADVISORY', penalty: 20, message: 'Test evidence is older than the code', unit: 'gates' },
  },
};

/**
 * Each raw finding is one check with the tickets (evidence) that failed it.
 * Penalties apply once per ticket, so 3 stale tickets cost 3 x 5 points. Any blocking finding makes
 * the release Not ready whatever the score; blocking findings also cost 25 points each, so a
 * Not ready release never shows a high score.
 * @param {Array<{check: string, evidence: Array}>} rawFindings
 * @returns {{verdict: string, score: number, threshold: number, configVersion: number, findings: Array}}
 */
export function score(rawFindings, config = DEFAULT_CONFIG) {
  const findings = rawFindings
    .filter((f) => f.evidence.length > 0)
    .map((f) => {
      const rule = config.checks[f.check];
      if (!rule) throw new Error(`Unknown check: ${f.check}`);
      const count = f.evidence.length;
      return {
        check: f.check,
        type: rule.type,
        count,
        penalty: rule.penalty * count,
        message: count === 1 ? rule.message : `${rule.message} (${count} ${rule.unit || 'tickets'})`,
        evidence: f.evidence,
      };
    });

  const blocking = findings.filter((f) => f.type === 'BLOCKING');
  const lost = findings.reduce((sum, f) => sum + f.penalty, 0);
  const value = Math.max(0, 100 - lost);

  let verdict;
  if (blocking.length > 0) verdict = 'NOT_READY';
  else if (value >= config.threshold) verdict = 'READY';
  else verdict = 'AT_RISK';

  // Blocking first, then the biggest penalties, so the agent reads the worst news first.
  findings.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'BLOCKING' ? -1 : 1;
    return b.penalty - a.penalty;
  });

  return { verdict, score: value, threshold: config.threshold, configVersion: config.configVersion, findings };
}
