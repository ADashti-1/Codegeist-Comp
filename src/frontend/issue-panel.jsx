import React, { useEffect, useState, useCallback } from 'react';
import ForgeReconciler, {
  Box,
  Stack,
  Inline,
  Heading,
  Text,
  Strong,
  Lozenge,
  Badge,
  Button,
  Spinner,
  SectionMessage,
  DynamicTable,
  Tabs,
  TabList,
  Tab,
  TabPanel,
  Select,
  TextArea,
  Label,
  List,
  ListItem,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { AsilLozenge, SeverityLozenge, ResultLozenge, IssueLink, ItemLine, StatCard, statusAppearance } from './shared';

const LEVEL_ORDER = ['Hazard', 'Safety Goal', 'Functional Safety Req', 'Technical Safety Req', 'Implementation', 'Verification'];
const QUICK_FIXABLE_RULES = new Set(['HAZ-001', 'SG-001', 'SG-002', 'FSR-001', 'TSR-001', 'VER-001', 'ASIL-001']);
const DECISION_OPTIONS = [
  { label: 'Approved', value: 'APPROVED' },
  { label: 'Approved with conditions', value: 'APPROVED_WITH_CONDITIONS' },
  { label: 'Rejected', value: 'REJECTED' },
];

const tabBody = xcss({ paddingTop: 'space.200' });
const levelBox = xcss({
  padding: 'space.100',
  borderLeftWidth: 'border.width.outline',
  borderLeftStyle: 'solid',
  borderLeftColor: 'color.border.brand',
});

const NotInScope = ({ message }) => (
  <SectionMessage title="Not part of a safety thread" appearance="information">
    <Text>{message}</Text>
    <Text>
      To bring it into scope, label it with <Strong>fusa-hazard</Strong>, <Strong>fusa-safety-goal</Strong>, <Strong>fusa-fsr</Strong>,{' '}
      <Strong>fusa-tsr</Strong> or <Strong>fusa-test</Strong> (plus <Strong>asil-a…asil-d</Strong>), or link it to an item that has one.
    </Text>
  </SectionMessage>
);

const Headline = ({ impact }) => {
  const appearance = impact.riskLevel === 'HIGH' ? 'error' : impact.riskLevel === 'MEDIUM' ? 'warning' : 'information';
  const goals = impact.safetyGoals.map((g) => g.key).join(', ');
  const failing = impact.reverification.filter((t) => t.result === 'FAILED').length;
  return (
    <SectionMessage appearance={appearance} title={`${impact.riskLevel} risk change · ASIL ${impact.highestAsil} thread`}>
      <Text>
        Changing <Strong>{impact.key}</Strong> touches {impact.safetyGoals.length} safety goal(s){goals ? ` (${goals})` : ''} and{' '}
        {impact.hazards.length} hazard(s). {impact.reverification.length} test(s) must be re-run
        {failing ? `, ${failing} currently FAILED` : ''}. Required review: {impact.review.independence}.
      </Text>
    </SectionMessage>
  );
};

const ImpactTab = ({ impact, onFixed }) => {
  const [fixingKey, setFixingKey] = useState(null);
  const [fixMsg, setFixMsg] = useState(null);

  const runQuickFix = async (g) => {
    const id = `${g.ruleId}-${g.key}`;
    setFixingKey(id);
    setFixMsg(null);
    const res = /** @type {any} */ (await invoke('quickFixFinding', { issueKey: g.key, ruleId: g.ruleId }));
    setFixingKey(null);
    if (res.ok) {
      setFixMsg({ appearance: 'success', text: res.data.action });
      onFixed();
    } else {
      setFixMsg({ appearance: 'error', text: res.error });
    }
  };

  return (
    <Stack space="space.200">
      <Headline impact={impact} />
      <Inline space="space.200" shouldWrap>
        <StatCard label="Highest ASIL" value={impact.highestAsil} />
        <StatCard label="Blast radius" value={`${impact.blastRadius} items`} />
        <StatCard label="Tests to re-run" value={impact.reverification.length} />
        <StatCard label="Open findings" value={impact.gaps.length} />
      </Inline>

      {impact.hazards.length + impact.safetyGoals.length > 0 ? (
        <Stack space="space.100">
          <Heading size="xsmall">At risk</Heading>
          {[...impact.hazards, ...impact.safetyGoals].map((i) => (
            <ItemLine key={i.key} item={i} />
          ))}
        </Stack>
      ) : null}

      <Stack space="space.100">
        <Heading size="xsmall">Re-verification plan</Heading>
        <DynamicTable
          head={{ cells: [{ key: 'k', content: 'Test' }, { key: 's', content: 'Summary' }, { key: 'r', content: 'Last result' }] }}
          rows={impact.reverification.map((t) => ({
            key: t.key,
            cells: [
              { key: 'k', content: <IssueLink issueKey={t.key} /> },
              { key: 's', content: t.summary },
              { key: 'r', content: <ResultLozenge result={t.result} /> },
            ],
          }))}
          emptyView={<Text>No verification is linked to this thread. That is a finding in itself.</Text>}
        />
      </Stack>

      {impact.affectedSiblings.length ? (
        <Stack space="space.100">
          <Heading size="xsmall">Also check (shares a requirement)</Heading>
          {impact.affectedSiblings.map((s) => (
            <ItemLine key={s.key} item={s} />
          ))}
        </Stack>
      ) : null}

      <Stack space="space.100">
        <Heading size="xsmall">Findings on this item</Heading>
        {fixMsg ? (
          <SectionMessage appearance={fixMsg.appearance}>
            <Text>{fixMsg.text}</Text>
          </SectionMessage>
        ) : null}
        {impact.gaps.length === 0 ? (
          <Inline space="space.100" alignBlock="center">
            <Lozenge appearance="success">clean</Lozenge>
            <Text>No traceability findings on this item.</Text>
          </Inline>
        ) : (
          impact.gaps.map((g) => {
            const id = `${g.ruleId}-${g.key}`;
            return (
              <Box key={id}>
                <Inline space="space.100" alignBlock="center" spread="space-between" shouldWrap>
                  <Inline space="space.100" alignBlock="center" shouldWrap>
                    <SeverityLozenge severity={g.severity} />
                    <Lozenge>{g.ruleId}</Lozenge>
                    <Text>{g.message}</Text>
                  </Inline>
                  {QUICK_FIXABLE_RULES.has(g.ruleId) ? (
                    <Button appearance="subtle" spacing="compact" isDisabled={fixingKey === id} onClick={() => runQuickFix(g)}>
                      {fixingKey === id ? 'Fixing…' : 'Quick fix'}
                    </Button>
                  ) : null}
                </Inline>
                <Text size="small" color="color.text.subtle">Fix: {g.fix}</Text>
              </Box>
            );
          })
        )}
      </Stack>
    </Stack>
  );
};

const LEVEL_SHORT_LABEL = {
  Hazard: 'Hazard',
  'Safety Goal': 'Safety Goal',
  'Functional Safety Req': 'FSR',
  'Technical Safety Req': 'TSR',
  Implementation: 'Impl',
  Verification: 'Test',
};

const ThreadTab = ({ thread }) => (
  <Stack space="space.200">
    <Box xcss={xcss({ padding: 'space.150', backgroundColor: 'elevation.surface.sunken', borderRadius: 'border.radius.200' })}>
      <Stack space="space.075">
        <Text size="small" color="color.text.subtle">ISO 26262 V-model traceability flow</Text>
        <Inline space="space.075" alignBlock="center" shouldWrap>
          {LEVEL_ORDER.map((level, idx) => {
            const items = thread.byLevel[level] || [];
            const hasSelf = items.some((i) => i.isSelf);
            const hasFailed = items.some((i) => i.testFailed);
            const appearance = hasFailed ? 'removed' : hasSelf ? 'new' : items.length ? 'success' : 'default';
            return (
              <Inline key={level} space="space.075" alignBlock="center">
                <Lozenge appearance={appearance} isBold={hasSelf || hasFailed}>
                  {`${LEVEL_SHORT_LABEL[level]} (${items.length})`}
                </Lozenge>
                {idx < LEVEL_ORDER.length - 1 ? <Text color="color.text.subtlest">→</Text> : null}
              </Inline>
            );
          })}
        </Inline>
      </Stack>
    </Box>
    {LEVEL_ORDER.filter((l) => thread.byLevel[l] && thread.byLevel[l].length).map((level) => (
      <Box key={level} xcss={levelBox}>
        <Stack space="space.075">
          <Inline space="space.100" alignBlock="center">
            <Heading size="xxsmall">{level}</Heading>
            <Badge>{thread.byLevel[level].length}</Badge>
          </Inline>
          {thread.byLevel[level].map((i) => (
            <Inline key={i.key} space="space.100" alignBlock="center" shouldWrap>
              {i.isSelf ? <Lozenge appearance="new" isBold>this item</Lozenge> : null}
              <IssueLink issueKey={i.key} />
              <Text>{i.summary}</Text>
              <AsilLozenge asil={i.asil} />
              <Lozenge appearance={statusAppearance(i.statusCategory)}>{i.status}</Lozenge>
              {i.testFailed ? <Lozenge appearance="removed" isBold>test failed</Lozenge> : null}
            </Inline>
          ))}
        </Stack>
      </Box>
    ))}
  </Stack>
);

const EvidenceTab = ({ graphContext, impact, assignee }) => {
  if (!graphContext) return <Text>Teamwork Graph context is not available for this item.</Text>;
  const { evidence, goals, independence } = graphContext;
  const indAppearance = independence.status === 'VIOLATION' ? 'error' : independence.status === 'OK' ? 'success' : 'information';
  const indTitle =
    independence.status === 'VIOLATION'
      ? 'You are not independent of the author for this ASIL'
      : independence.status === 'OK'
        ? 'Reviewer independence satisfied'
        : independence.status === 'NO_AUTHOR'
          ? 'No assignee: independence cannot be checked'
          : 'Independence could not be determined';
  return (
    <Stack space="space.200">
      <Text size="small" color="color.text.subtle">
        Live context from the Atlassian Teamwork Graph: development artifacts, goals and team membership connected to {impact.key}.
      </Text>
      <Heading size="xsmall">Development evidence</Heading>
      {evidence.available ? (
        <Stack space="space.100">
          <Inline space="space.200" shouldWrap>
            <StatCard label="Pull requests" value={evidence.counts.pullRequests} />
            <StatCard label="Commits" value={evidence.counts.commits} />
            <StatCard label="Builds" value={evidence.counts.builds} />
            <StatCard label="Deployments" value={evidence.counts.deployments} />
          </Inline>
          {evidence.deployed && impact.reverification.some((t) => t.result !== 'PASSED') ? (
            <SectionMessage appearance="error" title="Deployed with incomplete verification">
              <Text>This safety-relevant change has deployments in the graph while some of its verification has not passed.</Text>
            </SectionMessage>
          ) : null}
          {evidence.total === 0 ? (
            <SectionMessage appearance="warning" title="No code linked yet">
              <Text>
                No pull requests, commits or deployments are connected to {impact.key} in the Atlassian Teamwork Graph yet. Reference {impact.key} in a branch, commit or PR (GitHub/Bitbucket) to see live development evidence here.
              </Text>
            </SectionMessage>
          ) : (
            <List type="unordered">
              {evidence.pullRequests.map((p) => (
                <ListItem key={p.id}>
                  <Text>
                    {p.title}
                    {p.repository ? ` · ${p.repository}` : ''}
                  </Text>
                </ListItem>
              ))}
            </List>
          )}
        </Stack>
      ) : (
        <SectionMessage appearance="information" title="Teamwork Graph evidence unavailable">
          <Text>{evidence.reason || 'The graph did not return data for this item.'} Make sure the app was granted the Teamwork Graph scopes on install.</Text>
        </SectionMessage>
      )}

      <Heading size="xsmall">Goals this work rolls up to</Heading>
      {goals.goals.length ? (
        <List type="unordered">
          {goals.goals.map((g, i) => (
            <ListItem key={g.id || i}>
              <Text>{g.name}</Text>
            </ListItem>
          ))}
        </List>
      ) : (
        <Text>No goals linked in the Teamwork Graph.</Text>
      )}

      <Heading size="xsmall">Confirmation review independence</Heading>
      <SectionMessage appearance={indAppearance} title={indTitle}>
        <Text>
          {independence.needsIndependence
            ? `ASIL ${impact.highestAsil} requires the reviewer to be independent of the author.`
            : `ASIL ${impact.highestAsil} allows a peer review by anyone other than the author.`}{' '}
          {assignee ? `Author: ${assignee.displayName}.` : ''}
        </Text>
        {independence.authorTeams.length ? <Text>Author teams: {independence.authorTeams.map((t) => t.name).join(', ')}</Text> : null}
        {independence.sharedTeams.length ? <Text>Shared teams: {independence.sharedTeams.map((t) => t.name).join(', ')}</Text> : null}
        {independence.selfReview ? <Text>You are the assignee of this item.</Text> : null}
      </SectionMessage>
    </Stack>
  );
};

const SignOffTab = ({ data, onRecorded }) => {
  const [decision, setDecision] = useState(null);
  const [rationale, setRationale] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const { impact, records } = data;
  const blockers = impact.gaps.filter((g) => g.severity === 'blocker');

  const submit = async () => {
    setSaving(true);
    setMessage(null);
    const res = /** @type {any} */ (await invoke('recordImpact', { decision: decision && decision.value, rationale }));
    setSaving(false);
    if (res.ok) {
      setMessage({ appearance: 'success', text: `Recorded ${res.data.record.decision.replace(/_/g, ' ')}. A comment was added to the issue.` });
      setRationale('');
      setDecision(null);
      onRecorded();
    } else {
      setMessage({ appearance: 'error', text: res.error });
    }
  };

  return (
    <Stack space="space.200">
      <Text>
        Record the ISO 26262-8 change impact analysis for this item. The decision is stored in the SafetyThread audit trail and posted as a comment.
        ASIL C/D items cannot be completed through a gated workflow without an approved record.
      </Text>
      {data.latestRecordStale ? (
        <SectionMessage appearance="warning" title="Previous sign-off is stale">
          <Text>
            {data.staleItems.map((s) => s.key).join(', ')} changed after the last sign-off. Re-assess and record a new impact analysis to unlock the release gate.
          </Text>
        </SectionMessage>
      ) : null}
      {blockers.length ? (
        <SectionMessage appearance="warning" title={`${blockers.length} blocking finding(s) open`}>
          <Text>Approving with blockers open will be visible in the audit trail. Consider Rejected or Approved with conditions.</Text>
        </SectionMessage>
      ) : null}
      <Stack space="space.100">
        <Label labelFor="decision">Decision</Label>
        <Select inputId="decision" options={DECISION_OPTIONS} value={decision} onChange={(v) => setDecision(v)} placeholder="Choose a decision" />
        <Label labelFor="rationale">Rationale</Label>
        <TextArea
          id="rationale"
          value={rationale}
          onChange={(e) => setRationale(e.target.value)}
          placeholder={`e.g. Re-run ${impact.reverification.map((t) => t.key).join(', ') || 'HIL tests'} before merge; no interface change to sibling items.`}
        />
        <Inline>
          <Button appearance="primary" isDisabled={!decision || rationale.trim().length < 5 || saving} onClick={submit}>
            {saving ? 'Recording…' : 'Record impact analysis'}
          </Button>
        </Inline>
        {message ? (
          <SectionMessage appearance={message.appearance}>
            <Text>{message.text}</Text>
          </SectionMessage>
        ) : null}
      </Stack>
      <Heading size="xsmall">Audit trail</Heading>
      <DynamicTable
        head={{ cells: [{ key: 'at', content: 'When' }, { key: 'by', content: 'Who' }, { key: 'd', content: 'Decision' }, { key: 'a', content: 'ASIL' }, { key: 'r', content: 'Rationale' }] }}
        rows={[...records].reverse().map((r, i) => ({
          key: `r${i}`,
          cells: [
            { key: 'at', content: r.at.replace('T', ' ').slice(0, 16) },
            { key: 'by', content: r.byName || r.by || '—' },
            { key: 'd', content: <Lozenge appearance={r.decision === 'REJECTED' ? 'removed' : r.decision === 'APPROVED' ? 'success' : 'moved'}>{r.decision.replace(/_/g, ' ')}</Lozenge> },
            { key: 'a', content: r.highestAsil },
            { key: 'r', content: r.rationale },
          ],
        }))}
        emptyView={<Text>No impact analysis recorded yet.</Text>}
      />
    </Stack>
  );
};

const App = () => {
  const [state, setState] = useState(/** @type {any} */ ({ loading: true }));

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true }));
    const res = /** @type {any} */ (await invoke('getIssueAnalysis'));
    setState({ loading: false, res });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (state.loading && !state.res) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="medium" />
        <Text>Tracing the safety thread…</Text>
      </Inline>
    );
  }
  const { res } = state;
  if (!res.ok) {
    return (
      <SectionMessage appearance="error" title="SafetyThread could not analyse this issue">
        <Text>{res.error}</Text>
        <Button onClick={load}>Retry</Button>
      </SectionMessage>
    );
  }
  const data = res.data;
  if (!data.impact.inSafetyScope) return <NotInScope message={data.impact.message} />;
  const { impact } = data;
  const latest = data.latestRecord;

  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center" shouldWrap spread="space-between">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Lozenge appearance="new" isBold>{impact.level}</Lozenge>
          <AsilLozenge asil={impact.asil} />
          {impact.asilSource === 'inherited' ? <Text size="small" color="color.text.subtle">inherited</Text> : null}
          <Lozenge appearance={impact.riskLevel === 'HIGH' ? 'removed' : impact.riskLevel === 'MEDIUM' ? 'moved' : 'default'}>
            {impact.riskLevel} risk
          </Lozenge>
          {latest ? (
            data.latestRecordStale ? (
              <Lozenge appearance="moved">sign-off stale</Lozenge>
            ) : (
              <Lozenge appearance={latest.decision === 'REJECTED' ? 'removed' : 'success'}>impact {latest.decision.replace(/_/g, ' ').toLowerCase()}</Lozenge>
            )
          ) : (
            <Lozenge appearance="moved">impact not assessed</Lozenge>
          )}
        </Inline>
        <Button appearance="subtle" onClick={load} isDisabled={state.loading}>
          {state.loading ? 'Refreshing…' : 'Refresh'}
        </Button>
      </Inline>
      <Tabs id="safetythread-tabs">
        <TabList>
          <Tab>Impact</Tab>
          <Tab>Thread</Tab>
          <Tab>Evidence</Tab>
          <Tab>Sign-off</Tab>
        </TabList>
        <TabPanel>
          <Box xcss={tabBody}>
            <ImpactTab impact={impact} onFixed={load} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={tabBody}>
            <ThreadTab thread={data.thread} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={tabBody}>
            <EvidenceTab graphContext={data.graphContext} impact={impact} assignee={data.assignee} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={tabBody}>
            <SignOffTab data={data} onRecorded={load} />
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
