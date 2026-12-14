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
  Select,
  Link,
  Tabs,
  TabList,
  Tab,
  TabPanel,
  List,
  ListItem,
  Code,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { AsilLozenge, SeverityLozenge, IssueLink, StatCard } from './shared';
import { RULE_CATALOGUE } from '../domain/rule-catalogue';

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
        {seeding ? 'Creating 19 issues and waiting for Jira search…' : 'Load AEB demo safety case'}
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
  const [showScore, setShowScore] = useState(false);
  const [tab, setTab] = useState(0);

  const load = useCallback(async (version) => {
    setState((s) => ({ ...s, loading: true }));
    const res = /** @type {any} */ (await invoke('getProjectReadiness', { fixVersion: version || undefined }));
    setState({ loading: false, res });
  }, []);

  useEffect(() => {
    load('');
  }, [load]);

  // Jira's search index lags a few seconds behind newly created issues and
  // transitions. After seeding, poll until every new item is searchable, then
  // read once more so status changes have landed too (about 5-30 s).
  const settleAfterSeed = async (expectedMin) => {
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const read = async () => /** @type {any} */ (await invoke('getProjectReadiness', { fixVersion: appliedVersion || undefined }));
    for (let attempt = 0; attempt < 9; attempt += 1) {
      await pause(attempt === 0 ? 1500 : 3000);
      const res = await read();
      if (res.ok && (res.data.totalItems || 0) >= expectedMin) break;
    }
    await pause(3000);
    setState({ loading: false, res: await read() });
  };

  const seed = async () => {
    setSeeding(true);
    setSeedMsg(null);
    const res = /** @type {any} */ (await invoke('seedDemo'));
    if (res.ok) {
      const created = res.data.alreadyPresent === undefined;
      setSeedMsg(
        created
          ? { appearance: 'success', text: `${res.data.resumed ? 'Completed the demo safety case' : 'Created the demo safety case'}: ${res.data.created} new issues, ${res.data.links} new links. Open ${res.data.flagship} (brake ramp limiter) to see a high-risk change impact.` }
          : { appearance: 'information', text: `The demo safety case is already complete in this project (${res.data.alreadyPresent} issues). Open ${res.data.flagship} for the flagship change impact.` },
      );
      if (created) {
        const before = (state.res && state.res.ok && state.res.data.totalItems) || 0;
        await settleAfterSeed(before + res.data.created);
      } else {
        await load(appliedVersion);
      }
    } else {
      setSeedMsg({ appearance: 'error', text: res.error });
    }
    setSeeding(false);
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

  const subtitle = (
    <Text color="color.text.subtle">
      ISO 26262 traceability and safety-case readiness for {r.projectKey}
      {r.fixVersion ? `, release ${r.fixVersion}` : ''}.
    </Text>
  );
  const seedBanner = seedMsg ? (
    <SectionMessage appearance={seedMsg.appearance}>
      <Text>{seedMsg.text}</Text>
    </SectionMessage>
  ) : null;

  if (r.verdict === 'NO_DATA' && !r.fixVersion) {
    return (
      <Stack space="space.300">
        <Stack space="space.100">
          {subtitle}
          {seedBanner}
        </Stack>
        <Onboarding onSeed={seed} seeding={seeding} />
      </Stack>
    );
  }

  const actions = topActions(r.gaps, 3);

  return (
    <Stack space="space.200">
      <Inline space="space.200" alignBlock="end" spread="space-between" shouldWrap>
        {subtitle}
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
      {seedBanner}
      {r.timing && r.timing.capped ? (
        <SectionMessage appearance="warning" title={`Showing the first ${r.timing.maxIssues} safety items`}>
          <Text>This project has more safety items than one assessment loads. Scope the assessment to a fix version for a complete picture of a release.</Text>
        </SectionMessage>
      ) : null}

      <Tabs id="safetythread-cockpit-tabs" selected={tab} onChange={(index) => setTab(index)}>
        <TabList>
          <Tab>Overview</Tab>
          <Tab>Traceability</Tab>
          <Tab>{`Findings (${r.gaps.length})`}</Tab>
          <Tab>Baselines</Tab>
          <Tab>AI Assessor</Tab>
          <Tab>Rules</Tab>
        </TabList>
        <TabPanel>
          <Box xcss={tabBody}>
            <OverviewTab r={r} verdict={verdict} actions={actions} showScore={showScore} onToggleScore={() => setShowScore(!showScore)} onShowFindings={() => setTab(FINDINGS_TAB)} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={tabBody}>
            <TraceabilityTab matrix={r.matrix} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={tabBody}>
            <FindingsTab gaps={r.gaps} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={tabBody}>
            <Baselines fixVersion={r.fixVersion} current={r} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={tabBody}>
            <AssessorTab projectKey={r.projectKey} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={tabBody}>
            <RulesTab />
          </Box>
        </TabPanel>
      </Tabs>

      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          <Button appearance="subtle" onClick={seed} isDisabled={seeding}>
            {seeding ? 'Creating demo issues…' : 'Load AEB demo safety case'}
          </Button>
          <Text size="small" color="color.text.subtle">
            Live suspect-link monitoring is on: editing a requirement flags its passed tests for re-run. Ask the Safety Assessor in Rovo: "Is {r.projectKey} ready for the next safety release?"
          </Text>
        </Inline>
        {r.timing ? (
          <Text size="small" color="color.text.subtlest">
            {`Assessed ${r.timing.items} safety items in ${r.timing.loadMs + r.timing.analyseMs} ms (Jira load ${r.timing.loadMs} ms, rules ${r.timing.analyseMs} ms).`}
          </Text>
        ) : null}
        <Text size="small" color="color.text.subtlest">{r.toolNote}</Text>
      </Stack>
    </Stack>
  );
};

const tabBody = xcss({ paddingTop: 'space.200' });
const FINDINGS_TAB = 2;

/** Verdict, health score, headline numbers, next best actions and charts. */
const OverviewTab = ({ r, verdict, actions, showScore, onToggleScore, onShowFindings }) => {
  const asilName = (k) => (k === 'QM' ? 'QM' : k === 'Unassigned' ? 'No ASIL' : `ASIL ${k}`);
  const asilData = ['D', 'C', 'B', 'A', 'QM', 'Unassigned']
    .filter((k) => r.asilDistribution[k] > 0)
    .map((k) => ({ asil: asilName(k), label: asilName(k), value: r.asilDistribution[k] }));
  const levelData = LEVEL_ORDER.map((l) => ({ level: LEVEL_SHORT[l], count: r.countsByLevel[l] || 0, kind: 'Items' }));

  return (
    <Stack space="space.300">
      <Box xcss={hero}>
        <Stack space="space.200">
          <Stack space="space.100">
            <Inline space="space.150" alignBlock="center">
              <Heading size="xlarge">{verdict.text}</Heading>
              <Lozenge appearance={verdict.appearance} isBold>{r.blockers ? plural(r.blockers, 'blocker') : r.majors ? plural(r.majors, 'major finding') : 'no open findings'}</Lozenge>
            </Inline>
            <Text>{r.verdictReason}</Text>
          </Stack>
          <Stack space="space.075">
            <Inline space="space.100" alignBlock="center" spread="space-between">
              <Text>
                <Strong>{`Traceability health ${r.score}/100`}</Strong>
                {' · secondary indicator: the verdict above is set by open findings, never by this number.'}
              </Text>
              <Button appearance="subtle" onClick={onToggleScore}>
                {showScore ? 'Hide calculation' : 'How is this calculated?'}
              </Button>
            </Inline>
            <ProgressBar value={r.score / 100} appearance={r.verdict === 'READY' ? 'success' : 'default'} ariaLabel="Traceability health" />
          </Stack>
          {showScore ? <ScoreExplanation b={r.scoreBreakdown} blockers={r.blockers} /> : null}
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
                {`Fix these first: highest severity and ASIL, one line per root cause.${actions.remaining ? ` ${actions.remaining} more in the Findings tab.` : ''}`}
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
            <Inline>
              <Button appearance="subtle" onClick={onShowFindings}>
                {`See all ${plural(r.gaps.length, 'finding')}`}
              </Button>
            </Inline>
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
    </Stack>
  );
};

/** One row per safety goal: what refines it and how much of it is verified. */
const TraceabilityTab = ({ matrix }) => (
  <Stack space="space.100">
    <Heading size="medium">Traceability matrix by safety goal</Heading>
    <Text color="color.text.subtle">
      One row per safety goal, highest ASIL first. Reqs counts the functional and technical safety requirements below the goal; Verified is the share of them with at least one passed test that is not suspect. Open any item for its change impact, evidence and sign-off.
    </Text>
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
      rows={matrix.map((m) => ({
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
);

const SEVERITY_FILTERS = [
  ['blocker', 'Blockers'],
  ['major', 'Major'],
  ['minor', 'Minor'],
];

/** Every finding, with a severity filter (display only: the verdict still counts them all). */
const FindingsTab = ({ gaps }) => {
  const [severity, setSeverity] = useState('all');
  const count = (s) => gaps.filter((g) => g.severity === s).length;
  const shown = severity === 'all' ? gaps : gaps.filter((g) => g.severity === severity);

  return (
    <Stack space="space.100">
      <Heading size="medium">{`Findings (${gaps.length})`}</Heading>
      <Text color="color.text.subtle">Ordered by severity and ASIL. Each finding says exactly what to fix.</Text>
      {gaps.length ? (
        <Inline space="space.100" shouldWrap>
          <Button isSelected={severity === 'all'} onClick={() => setSeverity('all')}>
            {`All (${gaps.length})`}
          </Button>
          {SEVERITY_FILTERS.filter(([s]) => count(s) > 0).map(([s, label]) => (
            <Button key={s} isSelected={severity === s} onClick={() => setSeverity(s)}>
              {`${label} (${count(s)})`}
            </Button>
          ))}
        </Inline>
      ) : null}
      <DynamicTable
        key={severity}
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
        rows={shown.map((g, i) => ({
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
  );
};

const ASSESSOR_TOOLS = [
  ['Assess release readiness', 'The verdict, blockers and health score from the Overview tab, for the project or one fix version.', 'read'],
  ['Find traceability gaps', 'Every finding from the Findings tab, with its fix and ISO 26262 reference.', 'read'],
  ['Analyze change impact', 'For one work item: hazards and safety goals at risk, highest ASIL, tests to re-run and the review it needs.', 'read'],
  ['Get safety thread', 'The chain around one work item, from hazard to test, with ASIL and status at each level.', 'read'],
  ['Get safety evidence', 'Pull requests, commits, builds, deployments and goals linked to a work item, from the Teamwork Graph.', 'read'],
  ['Draft impact analysis', 'Saves a draft rationale on a work item, only after you confirm it in the chat. A person reviews, edits and signs it.', 'draft'],
];

/** What the Rovo agent does, what to ask it, and what it is not allowed to do. */
const AssessorTab = ({ projectKey }) => (
  <Stack space="space.300">
    <Stack space="space.100">
      <Heading size="medium">Safety Assessor in Rovo</Heading>
      <Text>
        An AI co-pilot that works from the same rules engine as this page, so its answers match the verdict and findings here. Open Rovo chat and choose <Strong>Safety Assessor</Strong>.
      </Text>
      <SectionMessage appearance="discovery" title="AI drafts, people decide">
        <Text>
          The assessor can explain the safety case and draft a change impact analysis. It cannot approve, sign off or change a safety item. A person reviews the draft in the Sign-off tab of the work item's SafetyThread panel and signs it; each sign-off is sealed into the item's hash-chained audit trail.
        </Text>
      </SectionMessage>
    </Stack>
    <Stack space="space.100">
      <Heading size="small">Try asking</Heading>
      <List type="unordered">
        <ListItem>
          <Text>{`"Is ${projectKey} ready for the next safety release?"`}</Text>
        </ListItem>
        <ListItem>
          <Text>{`"Which ASIL D requirements in ${projectKey} are missing tests?"`}</Text>
        </ListItem>
        <ListItem>
          <Text>From an open work item: "What is the safety impact of changing this issue?"</Text>
        </ListItem>
        <ListItem>
          <Text>From an open work item: "Draft the impact analysis for this change"</Text>
        </ListItem>
      </List>
    </Stack>
    <Stack space="space.100">
      <Heading size="small">What it can do</Heading>
      <DynamicTable
        head={{
          cells: [
            { key: 'n', content: 'Tool' },
            { key: 'd', content: 'What it returns' },
            { key: 'w', content: 'Access' },
          ],
        }}
        rows={ASSESSOR_TOOLS.map(([name, what, access]) => ({
          key: name,
          cells: [
            {
              key: 'n',
              content: (
                <Text>
                  <Strong>{name}</Strong>
                </Text>
              ),
            },
            { key: 'd', content: what },
            { key: 'w', content: access === 'read' ? <Lozenge>read only</Lozenge> : <Lozenge appearance="new">draft only, never a decision</Lozenge> },
          ],
        }))}
      />
      <Text size="small" color="color.text.subtle">
        The five read-only tools are also published as the SafetyThread MCP server, so a coding agent can ask whether a change is safety-relevant before it touches the code.
      </Text>
    </Stack>
    <Text size="small" color="color.text.subtlest">Rovo is not included in every Jira plan. Everything else in SafetyThread works without it.</Text>
  </Stack>
);

const VERDICT_RULES = [
  ['NOT_READY', 'Any open blocker. One is enough: the health score can never outvote it.'],
  ['CONDITIONAL', 'No blockers, but major findings. Each needs a documented disposition before release.'],
  ['READY', 'No blocking or major findings: every safety item in scope is traced and verified.'],
];

const LABELS = [
  ['fusa-hazard', 'Hazard (from the HARA)'],
  ['fusa-safety-goal', 'Safety goal'],
  ['fusa-fsr', 'Functional safety requirement'],
  ['fusa-tsr', 'Technical safety requirement'],
  ['fusa-impl', 'Implementation. Any other work item linked into a thread also counts as implementation.'],
  ['fusa-test', 'Verification test'],
  ['asil-qm, asil-a … asil-d', 'ASIL from the HARA. An item without one inherits the highest ASIL of the items it refines.'],
  ['asil-decomposed', 'Declared ASIL decomposition (ISO 26262-9:2018, clause 5), shown as ASIL A(B)'],
  ['test-failed', 'The test was run and failed'],
  ['fusa-suspect', 'Set by SafetyThread when something upstream changes after the test passed. Cleared when a re-run with evidence is recorded in the SafetyThread panel.'],
];

const RuleSeverity = ({ severity }) =>
  severity === 'asil' ? (
    <Inline space="space.050" alignBlock="center" shouldWrap>
      <SeverityLozenge severity="blocker" />
      <Text size="small">at ASIL C/D, otherwise</Text>
      <SeverityLozenge severity="major" />
    </Inline>
  ) : (
    <SeverityLozenge severity={severity} />
  );

/** How the verdict is reached, every rule with its ISO 26262 clause, and the labels read. */
const RulesTab = () => (
  <Stack space="space.300">
    <Stack space="space.100">
      <Heading size="medium">How the verdict is set</Heading>
      {VERDICT_RULES.map(([v, why]) => (
        <Inline key={v} space="space.100" alignBlock="center">
          <Lozenge appearance={VERDICT[v].appearance} isBold>
            {VERDICT[v].text}
          </Lozenge>
          <Text>{why}</Text>
        </Inline>
      ))}
      <Text size="small" color="color.text.subtle">
        Traceability health (0 to 100) is a secondary indicator: ASIL-weighted coverage minus 3 points per open blocker, at most 30. "How is this calculated?" on the Overview tab shows every point.
      </Text>
    </Stack>
    <Stack space="space.100">
      <Heading size="medium">{`Traceability rules (${RULE_CATALOGUE.length})`}</Heading>
      <Text color="color.text.subtle">Each finding comes from one of these rules and cites the ISO 26262:2018 clause an assessor would check it against.</Text>
      <DynamicTable
        head={{
          cells: [
            { key: 'id', content: 'Rule', width: 9 },
            { key: 'sc', content: 'Applies to', width: 12 },
            { key: 'ch', content: 'Checks that', width: 38 },
            { key: 'sv', content: 'Severity', width: 16 },
            { key: 'ref', content: 'ISO 26262 ref.', width: 25 },
          ],
        }}
        rows={RULE_CATALOGUE.map((rule) => ({
          key: rule.id,
          cells: [
            {
              key: 'id',
              content: (
                <Text>
                  <Strong>{rule.id}</Strong>
                </Text>
              ),
            },
            { key: 'sc', content: rule.scope },
            { key: 'ch', content: rule.checks },
            { key: 'sv', content: <RuleSeverity severity={rule.severity} /> },
            { key: 'ref', content: <Text size="small" color="color.text.subtle">{rule.ref}</Text> },
          ],
        }))}
      />
    </Stack>
    <Stack space="space.100">
      <Heading size="medium">Labels SafetyThread reads</Heading>
      <Text color="color.text.subtle">
        Items are classified by Jira labels, so SafetyThread works with any issue type scheme and needs no admin setup. Set them by hand, or from the SafetyThread panel on any work item.
      </Text>
      <DynamicTable
        head={{
          cells: [
            { key: 'l', content: 'Label', width: 22 },
            { key: 'm', content: 'Meaning', width: 78 },
          ],
        }}
        rows={LABELS.map(([label, meaning]) => ({
          key: label,
          cells: [
            { key: 'l', content: <Code>{label}</Code> },
            { key: 'm', content: meaning },
          ],
        }))}
      />
    </Stack>
    <Stack space="space.100">
      <Heading size="medium">Release gate</Heading>
      <Text>
        Optional: add the <Strong>SafetyThread ASIL C/D release gate</Strong> validator to a workflow transition, for example to Done. It blocks ASIL C/D safety items that have blocking findings, and ASIL C/D implementation work without a current, approved change impact analysis.
      </Text>
    </Stack>
  </Stack>
);

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The health score, item by item: nothing hidden. */
const ScoreExplanation = ({ b, blockers }) => (
  <Stack space="space.100">
    <Text size="small">
      Every hazard, goal, requirement and implementation item carries its ASIL weight (QM or no ASIL 0.5, A 1, B 2, C 3, D 4). An item with no findings earns its full weight, an item with only non-blocking findings earns half, an item with a blocker earns nothing.
    </Text>
    <DynamicTable
      head={{
        cells: [
          { key: 'a', content: 'ASIL' },
          { key: 'w', content: 'Weight' },
          { key: 'n', content: 'Items' },
          { key: 'c', content: 'No findings' },
          { key: 'm', content: 'Non-blocking only' },
          { key: 'b', content: 'With a blocker' },
          { key: 'e', content: 'Points earned / possible' },
        ],
      }}
      rows={b.rows.map((x) => ({
        key: x.asil,
        cells: [
          { key: 'a', content: x.asil === 'QM' ? <Lozenge>QM or none</Lozenge> : <AsilLozenge asil={x.asil} /> },
          { key: 'w', content: String(x.weight) },
          { key: 'n', content: String(x.items) },
          { key: 'c', content: String(x.clean) },
          { key: 'm', content: String(x.majorOnly) },
          { key: 'b', content: String(x.blocked) },
          { key: 'e', content: `${x.earned} / ${x.possible}` },
        ],
      }))}
    />
    <Text size="small">
      <Strong>{`${b.earned} / ${b.possible} points = ${b.weightedCoverage}%`}</Strong>
      {`, minus ${b.blockerPenalty} (3 per open blocker, ${plural(blockers, 'blocker')}, capped at 30) = ${b.score}/100.`}
    </Text>
  </Stack>
);

const VERDICT_SHORT = { READY: ['success', 'Ready'], CONDITIONAL: ['moved', 'Conditional'], NOT_READY: ['removed', 'Not ready'], NO_DATA: ['default', 'No data'] };

/** Frozen, SHA-256-sealed safety-case snapshots per release; optional Confluence publishing. */
const Baselines = ({ fixVersion, current }) => {
  const [data, setData] = useState(/** @type {any} */ (null));
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(/** @type {any} */ (null));
  const [space, setSpace] = useState(/** @type {any} */ (null));
  const [opened, setOpened] = useState(/** @type {any} */ (null));

  const refresh = useCallback(async () => {
    const res = /** @type {any} */ (await invoke('listBaselines'));
    setData(res);
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);

  const freeze = async () => {
    setBusy('create');
    setMsg(null);
    const res = /** @type {any} */ (await invoke('createBaseline', { label, fixVersion: fixVersion || undefined }));
    setBusy('');
    if (res.ok) {
      setLabel('');
      setMsg({ appearance: 'success', text: `Baseline "${res.data.label}" frozen: ${res.data.items} items, sealed ${res.data.contentHash.slice(0, 12)}…` });
      refresh();
    } else setMsg({ appearance: 'error', text: res.error });
  };
  const publish = async (id) => {
    setBusy(id);
    setMsg(null);
    const res = /** @type {any} */ (await invoke('publishBaseline', { id, spaceId: space && space.value }));
    setBusy('');
    if (res.ok) {
      setMsg({ appearance: 'success', text: `Published to Confluence: ${res.data.title}` });
      refresh();
    } else setMsg({ appearance: 'error', text: res.error });
  };
  const view = async (id) => {
    if (opened && opened.id === id) return setOpened(null);
    setBusy(`v${id}`);
    const res = /** @type {any} */ (await invoke('getBaseline', { id }));
    setBusy('');
    if (res.ok) setOpened(res.data);
    else setMsg({ appearance: 'error', text: res.error });
  };

  const list = data && data.ok ? data.data.baselines : [];
  const conf = data && data.ok ? data.data.confluence : { available: false };
  const spaceOptions = (conf.spaces || []).map((s) => ({ label: `${s.name} (${s.key})`, value: s.id }));

  return (
    <Stack space="space.150">
      <Stack space="space.050">
        <Heading size="medium">Release baselines</Heading>
        <Text color="color.text.subtle">
          Freeze the safety case for a release: verdict, health calculation, matrix, every finding and every sign-off, sealed with SHA-256 and chained to the previous baseline, so later edits in Jira cannot silently change what was released.
        </Text>
      </Stack>
      <Inline space="space.100" alignBlock="end" shouldWrap>
        <Stack space="space.050">
          <Label labelFor="baselineLabel">{fixVersion ? `Baseline name (release ${fixVersion})` : 'Baseline name (whole project)'}</Label>
          <Textfield id="baselineLabel" value={label} placeholder="e.g. AEB 2.3 release candidate" onChange={(e) => setLabel(e.target.value)} />
        </Stack>
        <Button appearance="primary" onClick={freeze} isDisabled={busy === 'create' || !label.trim()}>
          {busy === 'create' ? 'Freezing…' : 'Freeze baseline'}
        </Button>
        {conf.available && spaceOptions.length ? (
          <Stack space="space.050">
            <Label labelFor="confSpace">Confluence space for publishing</Label>
            <Select inputId="confSpace" options={spaceOptions} value={space} onChange={(v) => setSpace(v)} placeholder="Choose a space" />
          </Stack>
        ) : null}
      </Inline>
      {!data ? <Spinner size="small" /> : null}
      {data && !conf.available ? (
        <Text size="small" color="color.text.subtle">
          Confluence is not available on this site, so baselines are kept in Jira app storage. On a site with Confluence, each baseline can be published as an auditor-ready page.
        </Text>
      ) : null}
      {msg ? (
        <SectionMessage appearance={msg.appearance}>
          <Text>{msg.text}</Text>
        </SectionMessage>
      ) : null}
      {list.length ? (
        <DynamicTable
          head={{
            cells: [
              { key: 'n', content: 'Baseline' },
              { key: 'v', content: 'Verdict then' },
              { key: 'd', content: 'Since then' },
              { key: 's', content: 'Seal (SHA-256)' },
              { key: 'x', content: '' },
            ],
          }}
          rows={list.map((b) => {
            const [app, txt] = VERDICT_SHORT[b.verdict] || VERDICT_SHORT.NO_DATA;
            const sameScope = (b.fixVersion || null) === (fixVersion || null);
            const dBlock = current.blockers - b.blockers;
            const dScore = current.score - b.score;
            return {
              key: b.id,
              cells: [
                {
                  key: 'n',
                  content: (
                    <Stack space="space.0">
                      <Text>
                        <Strong>{b.label}</Strong>
                      </Text>
                      <Text size="small" color="color.text.subtle">{`${b.fixVersion ? `Release ${b.fixVersion} · ` : ''}${b.createdAt.slice(0, 16).replace('T', ' ')} UTC by ${b.createdByName || 'unknown'} · ${b.items} items`}</Text>
                    </Stack>
                  ),
                },
                {
                  key: 'v',
                  content: (
                    <Inline space="space.050" alignBlock="center">
                      <Lozenge appearance={app} isBold>{txt}</Lozenge>
                      <Text size="small">{`${plural(b.blockers, 'blocker')}, health ${b.score}`}</Text>
                    </Inline>
                  ),
                },
                {
                  key: 'd',
                  content: sameScope ? (
                    <Text size="small">{dBlock === 0 && dScore === 0 ? 'No change' : `${dBlock > 0 ? '+' : ''}${dBlock} blockers, health ${dScore > 0 ? '+' : ''}${dScore}`}</Text>
                  ) : (
                    <Text size="small" color="color.text.subtlest">Other scope</Text>
                  ),
                },
                { key: 's', content: <Text size="small">{`${b.contentHash.slice(0, 12)}…`}</Text> },
                {
                  key: 'x',
                  content: (
                    <Inline space="space.050" alignBlock="center" shouldWrap>
                      <Button appearance="subtle" onClick={() => view(b.id)} isDisabled={busy === `v${b.id}`}>
                        {opened && opened.id === b.id ? 'Close' : 'Verify & view'}
                      </Button>
                      {b.confluenceUrl ? (
                        <Link href={b.confluenceUrl} openNewTab>
                          Confluence page
                        </Link>
                      ) : conf.available ? (
                        <Button onClick={() => publish(b.id)} isDisabled={!space || busy === b.id}>
                          {busy === b.id ? 'Publishing…' : 'Publish to Confluence'}
                        </Button>
                      ) : null}
                    </Inline>
                  ),
                },
              ],
            };
          })}
        />
      ) : data ? (
        <Text size="small" color="color.text.subtle">No baselines yet.</Text>
      ) : null}
      {opened ? <BaselineDetail b={opened} /> : null}
    </Stack>
  );
};

const BaselineDetail = ({ b }) => (
  <SectionMessage appearance={b.sealIntact ? 'success' : 'error'} title={b.sealIntact ? `Seal verified: "${b.label}" is unchanged since it was frozen` : `Seal BROKEN: "${b.label}" was modified after it was frozen`}>
    <Stack space="space.100">
      <Text>{`${(VERDICT_SHORT[b.verdict] || VERDICT_SHORT.NO_DATA)[1]}: ${b.verdictReason}`}</Text>
      <Text size="small">{`Health ${b.score}/100 (${b.scoreBreakdown.earned}/${b.scoreBreakdown.possible} points = ${b.scoreBreakdown.weightedCoverage}%, minus ${b.scoreBreakdown.blockerPenalty}). ${plural(b.findings.length, 'finding')}; tests passed / failed / suspect / pending: ${b.tests.passed} / ${b.tests.failed} / ${b.tests.suspect} / ${b.tests.pending}.`}</Text>
      <Text size="small">
        {`Sign-offs: ${b.signOffs.map((s) => `${s.key} ${s.decision === 'NONE' ? 'none' : s.decision.replace(/_/g, ' ').toLowerCase()}${s.stale ? ' (stale)' : ''}`).join(', ') || 'none'}.`}
      </Text>
      <Text size="small" color="color.text.subtle">{`SHA-256 ${b.contentHash} · previous ${b.prevBaselineHash === 'GENESIS' ? 'none (first baseline)' : `${b.prevBaselineHash.slice(0, 12)}…`}`}</Text>
    </Stack>
  </SectionMessage>
);

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
