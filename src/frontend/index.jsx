import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, DynamicTable, Heading, Inline, LineChart, Link, Lozenge, SectionMessage,
  Select, Spinner, Stack, Text, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const selectBox = xcss({ width: '320px' });

const VERDICT = {
  READY: { label: 'Ready', appearance: 'success' },
  AT_RISK: { label: 'At risk', appearance: 'moved' },
  NOT_READY: { label: 'Not ready', appearance: 'removed' },
};

const CLASS_LABEL = {
  done: { label: 'Done', appearance: 'success' },
  inProgress: { label: 'In progress', appearance: 'inprogress' },
  notStarted: { label: 'Not started', appearance: 'new' },
  blocked: { label: 'Blocked', appearance: 'removed' },
  openBug: { label: 'Open bug', appearance: 'removed' },
  overdue: { label: 'Overdue', appearance: 'moved' },
  deferred: { label: 'Deferred', appearance: 'default' },
};

const GATE_STATE = {
  PASSED: { label: 'Passed', appearance: 'success' },
  STALE: { label: 'Evidence older than code', appearance: 'moved' },
  FAILED: { label: 'Failed', appearance: 'removed' },
  NOT_DONE: { label: 'Not done', appearance: 'inprogress' },
  MISSING: { label: 'Missing', appearance: 'removed' },
  OPTIONAL: { label: 'Optional', appearance: 'default' },
};

function Gates({ report, onCreate, creating }) {
  const gates = report.gates || [];
  const missing = gates.some((g) => g.state === 'MISSING');
  const head = {
    cells: [
      { key: 'gate', content: 'Gate' },
      { key: 'state', content: 'State' },
      { key: 'ticket', content: 'Ticket' },
      { key: 'evidence', content: 'Evidence' },
      { key: 'signoff', content: 'Signed off by' },
      { key: 'why', content: 'Why' },
    ],
  };
  const rows = gates.map((g, i) => {
    const st = GATE_STATE[g.state] || { label: g.state, appearance: 'default' };
    return {
      key: `${g.type}-${g.key || i}`,
      cells: [
        { key: 'gate', content: g.title },
        { key: 'state', content: <Lozenge appearance={st.appearance}>{st.label}</Lozenge> },
        { key: 'ticket', content: g.key ? <Link href={g.url} openNewTab>{g.key}</Link> : '—' },
        {
          key: 'evidence',
          content: g.evidence?.length
            ? <Stack space="space.0">{g.evidence.map((e) => (e.url ? <Link key={e.url} href={e.url} openNewTab>{e.name}</Link> : <Text key={e.name}>{e.name}</Text>))}</Stack>
            : '—',
        },
        { key: 'signoff', content: g.signedOffBy || '—' },
        { key: 'why', content: g.reasons?.length ? g.reasons.join('; ') : 'All checks passed' },
      ],
    };
  });
  return (
    <Stack space="space.100">
      <Inline space="space.150" alignBlock="center">
        <Heading size="small">{`Test gates (${report.release.type === 'hotfix' ? 'hotfix release' : 'standard release'})`}</Heading>
        {missing ? <Button onClick={onCreate} isDisabled={creating}>Create missing gate tickets</Button> : null}
        {creating ? <Spinner size="small" label="Creating gates" /> : null}
      </Inline>
      {report.lastCodeChangeAt ? <Text>{`Last code change in this release: ${report.lastCodeChangeAt.slice(0, 19).replace('T', ' ')} UTC`}</Text> : null}
      <DynamicTable head={head} rows={rows} />
    </Stack>
  );
}

function Overview({ overview, loading, onRun, onOpen }) {
  const head = {
    cells: [
      { key: 'release', content: 'Release' },
      { key: 'date', content: 'Date' },
      { key: 'verdict', content: 'Verdict' },
      { key: 'score', content: 'Score' },
      { key: 'progress', content: 'Done' },
      { key: 'findings', content: 'Blocking / advisory' },
      { key: 'top', content: 'Top issue' },
      { key: 'open', content: '' },
    ],
  };
  const rows = (overview?.releases || []).map((r) => {
    const v = VERDICT[r.verdict];
    const moved = r.slipped && r.previousVerdict ? ` (was ${VERDICT[r.previousVerdict]?.label || r.previousVerdict})` : '';
    return {
      key: r.versionId,
      cells: [
        { key: 'release', content: <Link href={r.url} openNewTab>{r.name}</Link> },
        { key: 'date', content: r.releaseDate ? `${r.releaseDate} (${r.daysToRelease}d)` : 'No date' },
        { key: 'verdict', content: <Inline space="space.050" alignBlock="center"><Lozenge appearance={v.appearance} isBold>{v.label}</Lozenge><Text>{moved}</Text></Inline> },
        { key: 'score', content: String(r.score) },
        { key: 'progress', content: `${r.done}/${r.total}` },
        { key: 'findings', content: `${r.blocking} / ${r.advisory}` },
        { key: 'top', content: r.topIssue ? (r.topLink ? <Link href={r.topLink} openNewTab>{r.topIssue}</Link> : r.topIssue) : 'None' },
        { key: 'open', content: <Button appearance="subtle" onClick={() => onOpen(r.versionId)}>Details</Button> },
      ],
    };
  });
  const c = overview?.counts;
  return (
    <Stack space="space.100">
      <Inline space="space.150" alignBlock="center">
        <Heading size="small">Upcoming releases</Heading>
        <Button onClick={onRun} isDisabled={loading}>{overview ? 'Re-check all' : 'Check all upcoming releases'}</Button>
        {loading ? <Spinner size="small" label="Checking releases" /> : null}
      </Inline>
      {c ? <Text>{`${c.notReady} not ready · ${c.atRisk} at risk · ${c.ready} ready`}</Text> : null}
      {overview ? <DynamicTable head={head} rows={rows} emptyView="No upcoming releases with a date" /> : null}
      {overview?.errors?.map((e) => <Text key={e.versionId}>{`${e.name}: ${e.error}`}</Text>)}
    </Stack>
  );
}

function History({ history }) {
  if (!history) return null;
  const blocks = [];
  if (history.slipped && history.previous) {
    const from = VERDICT[history.previous.verdict]?.label || history.previous.verdict;
    const alert = history.alert?.sent
      ? `Email sent to the ${history.alert.to} (about ${history.alert.issueKey}).`
      : history.alert?.reason ? `No email sent: ${history.alert.reason}.` : '';
    blocks.push(
      <SectionMessage key="slip" appearance="warning" title={`Slipped: was ${from} (score ${history.previous.score}) at the last check`}>
        <Text>{alert}</Text>
      </SectionMessage>,
    );
  } else if (history.previous) {
    const from = VERDICT[history.previous.verdict]?.label || history.previous.verdict;
    blocks.push(<Text key="prev">{`Last check: ${from}, score ${history.previous.score} (${history.previous.at.slice(0, 16).replace('T', ' ')} UTC)`}</Text>);
  }
  if (history.trend?.length >= 2) {
    blocks.push(
      <LineChart
        key="trend"
        data={history.trend}
        xAccessor="day"
        yAccessor="score"
        height={240}
        title="Readiness score by day"
        subtitle={history.trendSummary || undefined}
      />,
    );
  } else {
    blocks.push(<Text key="trend-note">The readiness trend fills in as this release is checked on more days. It is re-checked every hour.</Text>);
  }
  if (history.error) blocks.push(<Text key="err">{history.error}</Text>);
  return <Stack space="space.100">{blocks}</Stack>;
}

function releaseLabel(r) {
  return r.releaseDate ? `${r.name} (${r.releaseDate})` : r.name;
}

function Summary({ report }) {
  const s = report.summary;
  return (
    <Text>
      {`${s.done} of ${s.total} done · ${s.inProgress} in progress · ${s.notStarted} not started · ${s.blocked} blocked · ${s.openBugs} open bugs · ${s.overdue} overdue · ${s.stale} stale · ${s.deferred} deferred`}
    </Text>
  );
}

function Findings({ report }) {
  if (report.findings.length === 0) {
    return <SectionMessage appearance="success" title="No findings">Every ticket is done and every gate has passed.</SectionMessage>;
  }
  return (
    <Stack space="space.200">
      {report.findings.map((f) => (
        <SectionMessage
          key={f.check}
          appearance={f.type === 'BLOCKING' ? 'error' : 'warning'}
          title={`${f.type === 'BLOCKING' ? 'Blocking' : 'Advisory'}, -${f.penalty} points: ${f.message}`}
        >
          <Stack space="space.050">
            {f.evidence.map((e) => (
              <Text key={e.url + (e.note || '')}>
                <Link href={e.url} openNewTab>{e.label}</Link>
                {` · ${e.owner}${e.note ? ` · ${e.note}` : ''}`}
              </Text>
            ))}
          </Stack>
        </SectionMessage>
      ))}
    </Stack>
  );
}

function TicketTable({ report }) {
  const head = {
    cells: [
      { key: 'key', content: 'Ticket', isSortable: true },
      { key: 'summary', content: 'Summary' },
      { key: 'class', content: 'Readiness', isSortable: true },
      { key: 'status', content: 'Jira status' },
      { key: 'owner', content: 'Owner', isSortable: true },
    ],
  };
  const rows = report.tickets.map((t) => {
    const cls = CLASS_LABEL[t.class] || { label: t.class, appearance: 'default' };
    return {
      key: t.key,
      cells: [
        { key: t.key, content: <Link href={t.url} openNewTab>{t.key}</Link> },
        { key: t.summary, content: t.summary },
        { key: t.class, content: <Inline space="space.050"><Lozenge appearance={cls.appearance}>{cls.label}</Lozenge>{t.stale ? <Lozenge appearance="moved">Stale</Lozenge> : null}</Inline> },
        { key: t.status, content: t.status },
        { key: t.owner, content: t.owner },
      ],
    };
  });
  return <DynamicTable head={head} rows={rows} rowsPerPage={20} defaultSortKey="class" />;
}

function App() {
  const [releases, setReleases] = useState(null);
  const [selected, setSelected] = useState(null);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);
  const [overview, setOverview] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(false);

  useEffect(() => {
    invoke('getReleases')
      .then((res) => {
        setReleases(res.releases);
        if (res.releases.length > 0) setSelected(res.releases[0]);
      })
      .catch((e) => setError(e.message || String(e)));
  }, []);

  const runCheck = async (versionId) => {
    const id = versionId || selected?.id;
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      setReport(await invoke('checkReadiness', { versionId: id }));
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setLoading(false);
    }
  };

  const runOverview = async () => {
    setOverviewLoading(true);
    setError(null);
    try {
      setOverview(await invoke('checkUpcoming'));
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setOverviewLoading(false);
    }
  };

  const openRelease = (versionId) => {
    const r = releases.find((x) => x.id === versionId);
    if (r) setSelected(r);
    setReport(null);
    runCheck(versionId);
  };

  const createGates = async () => {
    if (!selected) return;
    setCreating(true);
    try {
      await invoke('createGates', { versionId: selected.id });
      setReport(await invoke('checkReadiness', { versionId: selected.id }));
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setCreating(false);
    }
  };

  if (error) return <SectionMessage appearance="error" title="Something went wrong">{error}</SectionMessage>;
  if (!releases) return <Spinner label="Loading releases" />;
  if (releases.length === 0) {
    return <SectionMessage appearance="information" title="No unreleased versions">Create a release (Fix Version) in this project to check its readiness.</SectionMessage>;
  }

  const options = releases.map((r) => ({ label: releaseLabel(r), value: r.id }));
  const verdict = report ? VERDICT[report.verdict] : null;

  return (
    <Stack space="space.300">
      <Overview overview={overview} loading={overviewLoading} onRun={runOverview} onOpen={openRelease} />
      <Heading size="small">Release details</Heading>
      <Inline space="space.200" alignBlock="center">
        <Box xcss={selectBox}>
          <Select
            options={options}
            value={selected ? { label: releaseLabel(selected), value: selected.id } : null}
            onChange={(opt) => { setSelected(releases.find((r) => r.id === opt.value)); setReport(null); }}
          />
        </Box>
        <Button appearance="primary" onClick={() => runCheck()} isDisabled={loading}>Check readiness</Button>
        {loading ? <Spinner size="small" label="Checking" /> : null}
      </Inline>

      {report ? (
        <Stack space="space.200">
          <Inline space="space.150" alignBlock="center">
            <Heading size="large">{`${report.release.name}`}</Heading>
            <Lozenge appearance={verdict.appearance} isBold>{verdict.label}</Lozenge>
            <Text>{`Score ${report.score} / 100 · threshold ${report.threshold}`}</Text>
          </Inline>
          <Text>
            {report.release.releaseDate
              ? `Release date ${report.release.releaseDate} · ${report.release.daysToRelease} days to go`
              : 'No release date set'}
          </Text>
          <Summary report={report} />
          <History history={report.history} />
          <Findings report={report} />
          <Gates report={report} onCreate={createGates} creating={creating} />
          {report.notYetChecked?.length ? (
            <SectionMessage appearance="information" title="Not checked yet">
              {report.notYetChecked.join(' · ')}
            </SectionMessage>
          ) : null}
          {report.notes?.map((n) => <Text key={n}>{n}</Text>)}
          <Heading size="small">Tickets</Heading>
          <TicketTable report={report} />
        </Stack>
      ) : null}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
