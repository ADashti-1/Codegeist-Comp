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
      {r.timing && r.timing.capped ? (
        <SectionMessage appearance="warning" title={`Showing the first ${r.timing.maxIssues} safety items`}>
          <Text>This project has more safety items than one assessment loads. Scope the assessment to a fix version for a complete picture of a release.</Text>
        </SectionMessage>
      ) : null}

      <Box xcss={hero}>
        <Stack space="space.200">
          <Inline space="space.200" alignBlock="start" spread="space-between" shouldWrap>
            <Stack space="space.100">
              <Inline space="space.150" alignBlock="center">
                <Heading size="xlarge">{verdict.text}</Heading>
                <Lozenge appearance={verdict.appearance} isBold>{r.blockers ? plural(r.blockers, 'blocker') : r.majors ? plural(r.majors, 'major finding') : 'no open findings'}</Lozenge>
              </Inline>
              <Text>{r.verdictReason}</Text>
            </Stack>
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
          <Stack space="space.075">
            <Inline space="space.100" alignBlock="center" spread="space-between">
              <Text>
                <Strong>{`Traceability health ${r.score}/100`}</Strong>
                {' · secondary indicator: the verdict above is set by open findings, never by this number.'}
              </Text>
              <Button appearance="subtle" onClick={() => setShowScore(!showScore)}>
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

      <Baselines fixVersion={r.fixVersion} current={r} />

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
