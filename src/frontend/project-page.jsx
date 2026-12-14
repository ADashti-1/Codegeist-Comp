import React, { useEffect, useState, useCallback } from 'react';
import ForgeReconciler, {
  Box,
  Stack,
  Inline,
  Heading,
  Text,
  Strong,
  Lozenge,
  Button,
  Spinner,
  SectionMessage,
  DynamicTable,
  ProgressBar,
  DonutChart,
  BarChart,
  Textfield,
  TextArea,
  Select,
  Label,
  EmptyState,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { AsilLozenge, SeverityLozenge, IssueLink, StatCard } from './shared';

const QUICK_FIXABLE_RULES = new Set(['HAZ-001', 'SG-001', 'SG-002', 'FSR-001', 'TSR-001', 'VER-001', 'ASIL-001']);
const SEVERITY_OPTIONS = [
  { label: 'All severities', value: 'all' },
  { label: 'Blocker', value: 'blocker' },
  { label: 'Major', value: 'major' },
  { label: 'Minor', value: 'minor' },
];
const ASIL_OPTIONS = [
  { label: 'All ASILs', value: 'all' },
  { label: 'ASIL D', value: 'D' },
  { label: 'ASIL C', value: 'C' },
  { label: 'ASIL B', value: 'B' },
  { label: 'ASIL A', value: 'A' },
  { label: 'QM', value: 'QM' },
];

const VERDICT = {
  READY: { appearance: 'success', text: 'Ready for release' },
  CONDITIONAL: { appearance: 'moved', text: 'Conditionally ready' },
  NOT_READY: { appearance: 'removed', text: 'Not ready' },
  NO_DATA: { appearance: 'default', text: 'No safety data' },
};
const LEVEL_ORDER = ['Hazard', 'Safety Goal', 'Functional Safety Req', 'Technical Safety Req', 'Implementation', 'Verification'];

const hero = xcss({
  padding: 'space.300',
  borderRadius: 'border.radius.300',
  backgroundColor: 'elevation.surface.raised',
  boxShadow: 'elevation.shadow.raised',
});
const half = xcss({ width: '48%', minWidth: '320px' });

const Onboarding = ({ onSeed, seeding }) => (
  <EmptyState
    header="No safety thread in this project yet"
    description="SafetyThread reads Jira labels (fusa-hazard, fusa-safety-goal, fusa-fsr, fusa-tsr, fusa-test, asil-a…asil-d) and issue links. Load a realistic Autonomous Emergency Braking safety case to see it in action: 19 linked issues with seeded gaps."
    primaryAction={
      <Button appearance="primary" onClick={onSeed} isDisabled={seeding}>
        {seeding ? 'Creating 19 issues…' : 'Load AEB demo safety case'}
      </Button>
    }
  />
);

const App = () => {
  const [state, setState] = useState(/** @type {any} */ ({ loading: true }));
  const [fixVersion, setFixVersion] = useState('');
  const [appliedVersion, setAppliedVersion] = useState('');
  const [seeding, setSeeding] = useState(false);
  const [removingDemo, setRemovingDemo] = useState(false);
  const [seedMsg, setSeedMsg] = useState(null);
  const [sevFilter, setSevFilter] = useState('all');
  const [asilFilter, setAsilFilter] = useState('all');
  const [searchFilter, setSearchFilter] = useState('');
  const [fixingId, setFixingId] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [exportMd, setExportMd] = useState(null);
  const [showTour, setShowTour] = useState(true);

  const load = useCallback(async (version) => {
    setState((s) => ({ ...s, loading: true }));
    const res = /** @type {any} */ (await invoke('getProjectReadiness', { fixVersion: version || undefined }));
    setState({ loading: false, res });
  }, []);

  useEffect(() => {
    load('');
  }, [load]);

  const seed = async () => {
    setSeeding(true);
    setSeedMsg(null);
    const res = /** @type {any} */ (await invoke('seedDemo'));
    setSeeding(false);
    if (res.ok) {
      setSeedMsg(
        res.data.alreadyPresent === undefined
          ? { appearance: 'success', text: `${res.data.resumed ? 'Completed the demo safety case' : 'Created the demo safety case'}: ${res.data.created} new issues, ${res.data.links} new links. Open ${res.data.flagship} (brake ramp limiter) to see a high-risk change impact.` }
          : { appearance: 'information', text: `The demo safety case is already complete in this project (${res.data.alreadyPresent} issues). Open ${res.data.flagship} for the flagship change impact.` },
      );
      load(appliedVersion);
    } else {
      setSeedMsg({ appearance: 'error', text: res.error });
    }
  };

  const removeDemoData = async () => {
    setRemovingDemo(true);
    setSeedMsg(null);
    const res = /** @type {any} */ (await invoke('removeDemo'));
    setRemovingDemo(false);
    if (res.ok) {
      setSeedMsg({ appearance: 'information', text: `Removed ${res.data.deleted} demo issue(s) from ${res.data.projectKey}.` });
      load(appliedVersion);
    } else {
      setSeedMsg({ appearance: 'error', text: res.error });
    }
  };

  const runQuickFix = async (g) => {
    const id = `${g.ruleId}-${g.key}`;
    setFixingId(id);
    setSeedMsg(null);
    const res = /** @type {any} */ (await invoke('quickFixFinding', { issueKey: g.key, ruleId: g.ruleId }));
    setFixingId(null);
    if (res.ok) {
      setSeedMsg({ appearance: 'success', text: res.data.action });
      load(appliedVersion);
    } else {
      setSeedMsg({ appearance: 'error', text: res.error });
    }
  };

  const runExport = async () => {
    setExporting(true);
    const res = /** @type {any} */ (await invoke('exportSafetyCase', { fixVersion: appliedVersion || undefined }));
    setExporting(false);
    if (res.ok) {
      setExportMd(res.data.markdown);
    } else {
      setSeedMsg({ appearance: 'error', text: res.error });
    }
  };

  if (state.loading && !state.res) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="large" />
        <Text>Assembling the safety case…</Text>
      </Inline>
    );
  }
  const { res } = state;
  if (!res.ok) {
    return (
      <SectionMessage appearance="error" title="SafetyThread could not load this project">
        <Text>{res.error}</Text>
        <Button onClick={() => load(appliedVersion)}>Retry</Button>
      </SectionMessage>
    );
  }
  const r = res.data;
  const verdict = VERDICT[r.verdict];

  const header = (
    <Stack space="space.100">
      <Heading size="large">SafetyThread cockpit</Heading>
      <Text color="color.text.subtle">
        ISO 26262 traceability and safety-case readiness for {r.projectKey}
        {r.fixVersion ? `, release ${r.fixVersion}` : ''}.
      </Text>
      {seedMsg ? (
        <SectionMessage appearance={seedMsg.appearance}>
          <Text>{seedMsg.text}</Text>
        </SectionMessage>
      ) : null}
      {r.hasDemoData && showTour ? (
        <SectionMessage
          appearance="discovery"
          title="AEB Demo Safety Case active — Quick Tour"
          actions={[<Button key="dismiss" appearance="subtle" onClick={() => setShowTour(false)}>Dismiss</Button>]}
        >
          <Text>
            1) Inspect the <Strong>Traceability Matrix</Strong> below. 2) Filter <Strong>Findings</Strong> and click <Strong>Quick fix</Strong> on a gap to auto-create/link the missing Jira item. 3) Open any issue to see the <Strong>SafetyThread Issue Panel</Strong> (V-model flow, Teamwork Graph evidence &amp; ASIL C/D sign-off). 4) Click <Strong>Export report</Strong> for a Markdown Safety Case or ask the <Strong>Safety Assessor</Strong> Rovo agent.
          </Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );

  if (r.verdict === 'NO_DATA' && !r.fixVersion) {
    return (
      <Stack space="space.300">
        {header}
        <Onboarding onSeed={seed} seeding={seeding} />
      </Stack>
    );
  }

  const asilData = Object.entries(r.asilDistribution)
    .filter(([, v]) => v > 0)
    .map(([k, v]) => ({ asil: k === 'QM' || k === 'Unassigned' ? k : `ASIL ${k}`, label: k === 'QM' || k === 'Unassigned' ? k : `ASIL ${k}`, value: v }));
  const levelData = LEVEL_ORDER.map((l) => ({ level: l, count: r.countsByLevel[l] || 0, kind: 'Items' }));
  const versionOptions = [{ label: 'All versions', value: '' }, ...(r.versions || []).map((v) => ({ label: v.name, value: v.name }))];
  const filteredGaps = r.gaps.filter((g) => {
    if (sevFilter !== 'all' && g.severity !== sevFilter) return false;
    if (asilFilter !== 'all' && g.asil !== asilFilter) return false;
    if (searchFilter.trim()) {
      const q = searchFilter.trim().toLowerCase();
      const hay = `${g.key} ${g.ruleId} ${g.summary} ${g.message} ${g.fix}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return (
    <Stack space="space.300">
      {header}

      <Box xcss={hero}>
        <Stack space="space.200">
          <Inline space="space.200" alignBlock="center" spread="space-between" shouldWrap>
            <Inline space="space.150" alignBlock="center">
              <Heading size="xlarge">{`${r.score}/100`}</Heading>
              <Lozenge appearance={verdict.appearance} isBold>{verdict.text}</Lozenge>
            </Inline>
            <Inline space="space.100" alignBlock="end">
              <Stack space="space.050">
                <Label labelFor="fixVersion">Fix version (optional)</Label>
                {versionOptions.length > 1 ? (
                  <Select
                    inputId="fixVersion"
                    options={versionOptions}
                    value={versionOptions.find((o) => o.value === fixVersion) || versionOptions[0]}
                    onChange={(opt) => {
                      const val = (opt && opt.value) || '';
                      setFixVersion(val);
                      setAppliedVersion(val);
                      load(val);
                    }}
                  />
                ) : (
                  <Textfield id="fixVersion" value={fixVersion} placeholder="e.g. AEB 2.3" onChange={(e) => setFixVersion(e.target.value)} />
                )}
              </Stack>
              <Button
                onClick={() => {
                  setAppliedVersion(fixVersion.trim());
                  load(fixVersion.trim());
                }}
                isDisabled={state.loading}
              >
                {state.loading ? 'Loading…' : 'Assess'}
              </Button>
              <Button appearance="subtle" onClick={runExport} isDisabled={exporting}>
                {exporting ? 'Exporting…' : 'Export report'}
              </Button>
            </Inline>
          </Inline>
          <ProgressBar value={r.score / 100} appearance={r.verdict === 'READY' ? 'success' : 'default'} ariaLabel="Safety case readiness" />
          <Inline space="space.200" shouldWrap>
            <StatCard label="Blocking findings" value={r.blockers} />
            <StatCard label="Major findings" value={r.majors} />
            <StatCard label="Verified requirements" value={`${r.verifiedRequirementCount}/${r.requirementCount} (${r.verificationCoverage}%)`} />
            <StatCard label="Tests passed / failed / pending" value={`${r.tests.passed} / ${r.tests.failed} / ${r.tests.pending}`} />
            <StatCard label="Items in safety scope" value={r.totalItems} />
          </Inline>
        </Stack>
      </Box>

      <Inline space="space.300" shouldWrap>
        <Box xcss={half}>
          <DonutChart
            title="ASIL distribution"
            subtitle="Hazards, goals, requirements and implementation"
            data={asilData}
            colorAccessor="asil"
            labelAccessor="label"
            valueAccessor="value"
            height={300}
            showMarkLabels
          />
        </Box>
        <Box xcss={half}>
          <BarChart title="Safety lifecycle coverage" subtitle="Items per V-model level" data={levelData} xAccessor="level" yAccessor="count" colorAccessor="kind" height={300} />
        </Box>
      </Inline>

      <Stack space="space.100">
        <Heading size="medium">Traceability matrix by safety goal</Heading>
        <DynamicTable
          head={{
            cells: [
              { key: 'g', content: 'Safety goal' },
              { key: 'a', content: 'ASIL' },
              { key: 'h', content: 'Hazards' },
              { key: 'q', content: 'Reqs' },
              { key: 'i', content: 'Impl' },
              { key: 't', content: 'Tests (pass/fail)' },
              { key: 'c', content: 'Verified' },
            ],
          }}
          rows={r.matrix.map((m) => ({
            key: m.key,
            cells: [
              {
                key: 'g',
                content: (
                  <Inline space="space.100" shouldWrap>
                    <IssueLink issueKey={m.key} />
                    <Text>{m.summary}</Text>
                  </Inline>
                ),
              },
              { key: 'a', content: <AsilLozenge asil={m.asil} /> },
              { key: 'h', content: m.hazards.join(', ') || '—' },
              { key: 'q', content: String(m.requirements) },
              { key: 'i', content: String(m.implementations) },
              { key: 't', content: `${m.tests} (${m.passedTests}/${m.failedTests})` },
              {
                key: 'c',
                content: (
                  <Lozenge appearance={m.coverage === 100 ? 'success' : m.coverage >= 50 ? 'moved' : 'removed'} isBold>
                    {`${m.coverage}%`}
                  </Lozenge>
                ),
              },
            ],
          }))}
          emptyView={<Text>No safety goals found.</Text>}
        />
      </Stack>

      <Stack space="space.100">
        <Heading size="medium">{`Findings (${filteredGaps.length}${filteredGaps.length !== r.gaps.length ? ` of ${r.gaps.length}` : ''})`}</Heading>
        <Text color="color.text.subtle">Ordered by severity and ASIL. Each finding says exactly what to fix.</Text>
        <Inline space="space.150" alignBlock="end" shouldWrap>
          <Stack space="space.050">
            <Label labelFor="sevFilter">Severity</Label>
            <Select
              inputId="sevFilter"
              options={SEVERITY_OPTIONS}
              value={SEVERITY_OPTIONS.find((o) => o.value === sevFilter)}
              onChange={(opt) => setSevFilter((opt && opt.value) || 'all')}
            />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="asilFilter">ASIL</Label>
            <Select
              inputId="asilFilter"
              options={ASIL_OPTIONS}
              value={ASIL_OPTIONS.find((o) => o.value === asilFilter)}
              onChange={(opt) => setAsilFilter((opt && opt.value) || 'all')}
            />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="searchFilter">Search</Label>
            <Textfield id="searchFilter" value={searchFilter} placeholder="Issue key, rule, or text" onChange={(e) => setSearchFilter(e.target.value)} />
          </Stack>
        </Inline>
        <DynamicTable
          rowsPerPage={15}
          head={{
            cells: [
              { key: 's', content: 'Severity' },
              { key: 'r', content: 'Rule' },
              { key: 'k', content: 'Issue' },
              { key: 'l', content: 'Level' },
              { key: 'a', content: 'ASIL' },
              { key: 'm', content: 'Problem' },
              { key: 'f', content: 'Fix' },
              { key: 'act', content: 'Action' },
            ],
          }}
          rows={filteredGaps.map((g, i) => {
            const id = `${g.ruleId}-${g.key}`;
            return {
              key: `${id}-${i}`,
              cells: [
                { key: 's', content: <SeverityLozenge severity={g.severity} /> },
                { key: 'r', content: g.ruleId },
                { key: 'k', content: <IssueLink issueKey={g.key} /> },
                { key: 'l', content: g.level },
                { key: 'a', content: g.asil === 'n/a' ? '—' : <AsilLozenge asil={g.asil} /> },
                { key: 'm', content: g.message },
                { key: 'f', content: g.fix },
                {
                  key: 'act',
                  content: QUICK_FIXABLE_RULES.has(g.ruleId) ? (
                    <Button appearance="subtle" spacing="compact" isDisabled={fixingId === id} onClick={() => runQuickFix(g)}>
                      {fixingId === id ? 'Fixing…' : 'Quick fix'}
                    </Button>
                  ) : (
                    '—'
                  ),
                },
              ],
            };
          })}
          emptyView={
            <Text>
              <Strong>No findings.</Strong> Every hazard, goal and requirement is traced and verified.
            </Text>
          }
        />
      </Stack>

      {exportMd ? (
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center" spread="space-between">
            <Heading size="medium">Exported Safety Case (Markdown)</Heading>
            <Button appearance="subtle" onClick={() => setExportMd(null)}>
              Close
            </Button>
          </Inline>
          <TextArea value={exportMd} isReadOnly minimumRows={10} />
        </Stack>
      ) : null}

      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Button appearance="subtle" onClick={seed} isDisabled={seeding}>
          {seeding ? 'Creating demo issues…' : 'Load AEB demo safety case'}
        </Button>
        {r.hasDemoData ? (
          <Button appearance="subtle" onClick={removeDemoData} isDisabled={removingDemo}>
            {removingDemo ? 'Removing demo…' : 'Remove demo data'}
          </Button>
        ) : null}
        <Text size="small" color="color.text.subtle">Ask the Safety Assessor agent in Rovo: "Is {r.projectKey} ready for the next safety release?"</Text>
      </Inline>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
