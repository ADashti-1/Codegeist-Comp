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
  Label,
  EmptyState,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { AsilLozenge, SeverityLozenge, IssueLink, StatCard } from './shared';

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
const actionsBox = xcss({
  padding: 'space.200',
  borderRadius: 'border.radius.200',
  borderLeftWidth: 'border.width.outline',
  borderLeftStyle: 'solid',
  borderLeftColor: 'color.border.warning',
  backgroundColor: 'elevation.surface.raised',
  boxShadow: 'elevation.shadow.raised',
});
const LEVEL_SHORT = { Hazard: 'HAZ', 'Safety Goal': 'SG', 'Functional Safety Req': 'FSR', 'Technical Safety Req': 'TSR', Implementation: 'IMPL', Verification: 'TEST' };
// Chart palettes take CSS colours (design-token names render black). Atlassian
// palette values, chosen to read on both light and dark themes.
const ASIL_COLORS = [
  { key: 'ASIL D', value: '#C9372C' },
  { key: 'ASIL C', value: '#F15B50' },
  { key: 'ASIL B', value: '#E56910' },
  { key: 'ASIL A', value: '#F5CD47' },
  { key: 'QM', value: '#1D7AFC' },
  { key: 'No ASIL', value: '#8590A2' },
];

/** Findings that share one root cause (same rule and message) become one action. */
function topActions(gaps, n) {
  const groups = new Map();
  for (const g of gaps) {
    const id = `${g.ruleId}|${g.message}`;
    if (!groups.has(id)) groups.set(id, { ...g, keys: [] });
    groups.get(id).keys.push(g.key);
  }
  const all = [...groups.values()];
  return { top: all.slice(0, n), remaining: Math.max(0, all.length - n) };
}

const Onboarding = ({ onSeed, seeding }) => (
  <EmptyState
    header="No safety thread in this project yet"
    description="Start with your own work: open any work item, choose SafetyThread from its app actions, and say what it is (hazard, safety goal, requirement, code or test), its ASIL and what it traces to. Or load a realistic Autonomous Emergency Braking safety case (19 linked items with deliberate gaps) to see the whole cockpit at once."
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
  const [seedMsg, setSeedMsg] = useState(null);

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
      <Text color="color.text.subtle">
        ISO 26262 traceability and safety-case readiness for {r.projectKey}
        {r.fixVersion ? `, release ${r.fixVersion}` : ''}.
      </Text>
      {seedMsg ? (
        <SectionMessage appearance={seedMsg.appearance}>
          <Text>{seedMsg.text}</Text>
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

  const asilName = (k) => (k === 'QM' ? 'QM' : k === 'Unassigned' ? 'No ASIL' : `ASIL ${k}`);
  const asilData = ['D', 'C', 'B', 'A', 'QM', 'Unassigned']
    .filter((k) => r.asilDistribution[k] > 0)
    .map((k) => ({ asil: asilName(k), label: asilName(k), value: r.asilDistribution[k] }));
  const levelData = LEVEL_ORDER.map((l) => ({ level: LEVEL_SHORT[l], count: r.countsByLevel[l] || 0, kind: 'Items' }));
  const actions = topActions(r.gaps, 3);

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
                <Textfield id="fixVersion" value={fixVersion} placeholder="e.g. AEB 2.3" onChange={(e) => setFixVersion(e.target.value)} />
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
            </Inline>
          </Inline>
          <ProgressBar value={r.score / 100} appearance={r.verdict === 'READY' ? 'success' : 'default'} ariaLabel="Safety case readiness" />
          <Inline space="space.200" shouldWrap>
            <StatCard label="Blocking findings" value={r.blockers} />
            <StatCard label="Major findings" value={r.majors} />
            <StatCard label="Verified requirements" value={`${r.verifiedRequirementCount}/${r.requirementCount} (${r.verificationCoverage}%)`} />
            <StatCard label="Tests passed / failed / pending" value={`${r.tests.passed} / ${r.tests.failed} / ${r.tests.pending}`} />
            <StatCard label="Suspect tests (upstream changed)" value={r.tests.suspect || 0} />
            <StatCard label="Items in safety scope" value={r.totalItems} />
          </Inline>
        </Stack>
      </Box>

      {r.gaps.length ? (
        <Box xcss={actionsBox}>
          <Stack space="space.150">
            <Stack space="space.050">
              <Heading size="small">Next best actions</Heading>
              <Text size="small" color="color.text.subtle">
                {`Fix these first: highest severity and ASIL, one line per root cause.${actions.remaining ? ` ${actions.remaining} more in Findings below.` : ''}`}
              </Text>
            </Stack>
            {actions.top.map((g, i) => (
              <Inline key={`${g.ruleId}-${g.key}-top`} space="space.150" alignBlock="start">
                <Lozenge appearance="new" isBold>{String(i + 1)}</Lozenge>
                <Stack space="space.050">
                  <Text>
                    <Strong>{g.fix}</Strong>
                  </Text>
                  <Inline space="space.100" alignBlock="center" shouldWrap>
                    <SeverityLozenge severity={g.severity} />
                    {g.asil === 'n/a' ? null : <AsilLozenge asil={g.asil} />}
                    {g.keys.map((k) => (
                      <IssueLink key={k} issueKey={k} />
                    ))}
                    <Text size="small" color="color.text.subtle">{g.message}</Text>
                  </Inline>
                  <Text size="small" color="color.text.subtlest">{g.ref}</Text>
                </Stack>
              </Inline>
            ))}
          </Stack>
        </Box>
      ) : (
        <SectionMessage appearance="success" title="Nothing to fix">
          <Text>Every hazard, goal and requirement in scope is traced and verified. Suspect-link monitoring stays on and will flag tests the moment a requirement changes.</Text>
        </SectionMessage>
      )}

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
            colorPalette={ASIL_COLORS}
          />
        </Box>
        <Box xcss={half}>
          <BarChart title="Safety lifecycle coverage" subtitle="Items per V-model level: hazard → goal → FSR → TSR → implementation → test" data={levelData} xAccessor="level" yAccessor="count" colorAccessor="kind" height={300} />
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
              { key: 't', content: 'Tests (pass/fail/suspect)' },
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
              { key: 't', content: `${m.tests} (${m.passedTests}/${m.failedTests}/${m.suspectTests || 0})` },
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
        <Heading size="medium">{`Findings (${r.gaps.length})`}</Heading>
        <Text color="color.text.subtle">Ordered by severity and ASIL. Each finding says exactly what to fix.</Text>
        <DynamicTable
          rowsPerPage={15}
          head={{
            cells: [
              { key: 's', content: 'Severity' },
              { key: 'r', content: 'Rule' },
              { key: 'k', content: 'Issue' },
              { key: 'a', content: 'ASIL' },
              { key: 'm', content: 'Problem' },
              { key: 'f', content: 'Fix' },
              { key: 'ref', content: 'ISO 26262 ref.' },
            ],
          }}
          rows={r.gaps.map((g, i) => ({
            key: `${g.ruleId}-${g.key}-${i}`,
            cells: [
              { key: 's', content: <SeverityLozenge severity={g.severity} /> },
              { key: 'r', content: g.ruleId },
              {
                key: 'k',
                content: (
                  <Stack space="space.0">
                    <IssueLink issueKey={g.key} />
                    <Text size="small" color="color.text.subtle">{LEVEL_SHORT[g.level] || g.level}</Text>
                  </Stack>
                ),
              },
              { key: 'a', content: g.asil === 'n/a' ? '—' : <AsilLozenge asil={g.asil} /> },
              { key: 'm', content: g.message },
              { key: 'f', content: g.fix },
              { key: 'ref', content: <Text size="small" color="color.text.subtle">{g.ref}</Text> },
            ],
          }))}
          emptyView={
            <Text>
              <Strong>No findings.</Strong> Every hazard, goal and requirement is traced and verified.
            </Text>
          }
        />
      </Stack>

      <Inline space="space.100" alignBlock="center">
        <Button appearance="subtle" onClick={seed} isDisabled={seeding}>
          {seeding ? 'Creating demo issues…' : 'Load AEB demo safety case'}
        </Button>
        <Text size="small" color="color.text.subtle">
          Live suspect-link monitoring is on: editing a requirement flags its passed tests for re-run. Ask the Safety Assessor in Rovo: "Is {r.projectKey} ready for the next safety release?"
        </Text>
      </Inline>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
