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
  Textfield,
  Checkbox,
  Label,
  List,
  ListItem,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { AsilLozenge, SeverityLozenge, ResultLozenge, IssueLink, ItemLine, StatCard, statusAppearance } from './shared';

const LEVEL_ORDER = ['Hazard', 'Safety Goal', 'Functional Safety Req', 'Technical Safety Req', 'Implementation', 'Verification'];
const DECISION_OPTIONS = [
  { label: 'Approved', value: 'APPROVED' },
  { label: 'Approved with conditions', value: 'APPROVED_WITH_CONDITIONS' },
  { label: 'Rejected', value: 'REJECTED' },
];

const tabBody = xcss({ paddingTop: 'space.200' });
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const levelBox = xcss({
  padding: 'space.100',
  borderLeftWidth: 'border.width.outline',
  borderLeftStyle: 'solid',
  borderLeftColor: 'color.border.brand',
});

const LEVEL_OPTIONS = [
  { label: 'Hazard (HARA)', value: 'HAZ' },
  { label: 'Safety goal', value: 'SG' },
  { label: 'Functional safety requirement', value: 'FSR' },
  { label: 'Technical safety requirement', value: 'TSR' },
  { label: 'Implementation (code / design)', value: 'IMPL' },
  { label: 'Verification (test)', value: 'TEST' },
];
const LEVEL_CODE_ORDER = LEVEL_OPTIONS.map((o) => o.value);
const ASIL_OPTIONS = [
  { label: 'Inherit from what it traces to', value: '' },
  { label: 'ASIL D', value: 'D' },
  { label: 'ASIL C', value: 'C' },
  { label: 'ASIL B', value: 'B' },
  { label: 'ASIL A', value: 'A' },
  { label: 'QM (no ASIL)', value: 'QM' },
];
const LEVEL_FROM_NAME = { Hazard: 'HAZ', 'Safety Goal': 'SG', 'Functional Safety Req': 'FSR', 'Technical Safety Req': 'TSR', Implementation: 'IMPL', Verification: 'TEST' };

/**
 * Bring-your-own-data flow: classify the current issue and trace it to an
 * existing safety item, without knowing the label scheme.
 */
const ClassifyForm = ({ currentLevel = null, currentDecomposed = false, onDone }) => {
  const [level, setLevel] = useState(currentLevel ? LEVEL_OPTIONS.find((o) => o.value === currentLevel) : null);
  const [asil, setAsil] = useState(ASIL_OPTIONS[0]);
  const [decomposed, setDecomposed] = useState(currentDecomposed);
  const [trace, setTrace] = useState(null);
  const [candidates, setCandidates] = useState(/** @type {any[] | null} */ (null));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);

  useEffect(() => {
    invoke('getTraceCandidates').then((r) => setCandidates(/** @type {any} */ (r).ok ? /** @type {any} */ (r).data : []));
  }, []);

  // Offer what this level would normally trace up to; fall back to everything.
  const idx = level ? LEVEL_CODE_ORDER.indexOf(level.value) : -1;
  const pool = candidates || [];
  const upstream = idx > 0 ? pool.filter((c) => LEVEL_CODE_ORDER.indexOf(c.level) < idx) : pool;
  const traceOptions = (upstream.length ? upstream : pool).map((c) => ({
    label: `${c.level} ${c.key} · ${c.summary}${c.asil ? ` (ASIL ${c.asil})` : ''}`.slice(0, 110),
    value: c.key,
  }));

  const submit = async () => {
    setSaving(true);
    setMessage(null);
    const res = /** @type {any} */ (
      await invoke('classifyIssue', { level: level.value, asil: asil.value, traceTo: trace && trace.value, decomposed: asil.value ? decomposed : undefined })
    );
    setSaving(false);
    if (res.ok) {
      const d = res.data;
      setMessage({ appearance: 'success', text: `Classified as ${d.level}${d.tracedTo ? ` and traced to ${d.tracedTo}` : ''}.` });
      onDone();
    } else {
      setMessage({ appearance: 'error', text: res.error });
    }
  };

  return (
    <Stack space="space.100">
      <Label labelFor="st-level">Lifecycle level</Label>
      <Select inputId="st-level" options={LEVEL_OPTIONS} value={level} onChange={(v) => { setLevel(v); setTrace(null); }} placeholder="What is this item in the safety case?" />
      <Label labelFor="st-asil">ASIL</Label>
      <Select inputId="st-asil" options={ASIL_OPTIONS} value={asil} onChange={(v) => setAsil(v)} />
      {asil.value && asil.value !== 'D' ? (
        <Stack space="space.050">
          <Checkbox
            name="st-decomposed"
            label="This is an ASIL decomposition (one of two redundant, independent requirements)"
            isChecked={decomposed}
            onChange={(e) => setDecomposed(e.target.checked)}
          />
          <Text size="small" color="color.text.subtle">
            ISO 26262-9:2018 clause 5. Shown as e.g. ASIL A(B). SafetyThread checks that a partner under the same parent completes a valid scheme, and flags it if not.
          </Text>
        </Stack>
      ) : null}
      <Label labelFor="st-trace">Traces to (optional)</Label>
      <Select
        inputId="st-trace"
        options={traceOptions}
        value={trace}
        onChange={(v) => setTrace(v)}
        isClearable
        isLoading={candidates === null}
        placeholder={candidates && !candidates.length ? 'No safety items in this project yet' : 'Pick the item this one refines, implements or verifies'}
      />
      <Inline>
        <Button appearance="primary" isDisabled={!level || saving} onClick={submit}>
          {saving ? 'Saving…' : 'Apply'}
        </Button>
      </Inline>
      {message ? (
        <SectionMessage appearance={message.appearance}>
          <Text>{message.text}</Text>
        </SectionMessage>
      ) : null}
      <Text size="small" color="color.text.subtle">
        Stored as ordinary Jira labels (fusa-*, asil-*) and an issue link, so JQL, boards and other tools see the same thing.
      </Text>
    </Stack>
  );
};

const NotInScope = ({ message, onDone }) => (
  <Stack space="space.200">
    <SectionMessage title="Not part of a safety thread yet" appearance="information">
      <Text>{message}</Text>
      <Text>Say what this item is in the safety case and what it traces to. SafetyThread then analyses it with the rest of the thread.</Text>
    </SectionMessage>
    <ClassifyForm onDone={onDone} />
  </Stack>
);

const Headline = ({ impact }) => {
  const appearance = impact.riskLevel === 'HIGH' ? 'error' : impact.riskLevel === 'MEDIUM' ? 'warning' : 'information';
  const goals = impact.safetyGoals.map((g) => g.key).join(', ');
  const failing = impact.reverification.filter((t) => t.result === 'FAILED').length;
  const suspect = impact.reverification.filter((t) => t.result === 'SUSPECT').length;
  return (
    <SectionMessage appearance={appearance} title={`${impact.riskLevel} risk change · ASIL ${impact.highestAsil} thread`}>
      <Text>
        Changing <Strong>{impact.key}</Strong> touches {plural(impact.safetyGoals.length, 'safety goal')}
        {goals ? ` (${goals})` : ''} and {plural(impact.hazards.length, 'hazard')}. {plural(impact.reverification.length, 'test')} must be re-run
        {failing ? `, ${failing} currently FAILED` : ''}
        {suspect ? `, ${suspect} SUSPECT` : ''}. Required review: {impact.review.independence}.
      </Text>
    </SectionMessage>
  );
};

const SuspectBanner = ({ data }) => {
  const { impact, suspectInfo, suspectDownstream } = data;
  if (impact.suspect) {
    return (
      <SectionMessage appearance="warning" title="Suspect verification: re-run this test">
        <Text>
          {suspectInfo
            ? `This test passed before ${suspectInfo.source.key} (${suspectInfo.source.level}) changed its ${suspectInfo.fields.join(', ')} on ${suspectInfo.at.slice(0, 10)}. `
            : 'Something upstream changed after this test passed. '}
          Its result no longer counts as evidence. Re-run it, then record the result with its evidence below. Moving the test to Done alone does not clear the flag.
        </Text>
      </SectionMessage>
    );
  }
  if (suspectDownstream && suspectDownstream.length) {
    return (
      <SectionMessage appearance="warning" title={`${plural(suspectDownstream.length, 'test')} in this thread ${suspectDownstream.length === 1 ? 'is' : 'are'} suspect`}>
        <Text>{`${suspectDownstream.join(', ')} passed before an upstream change and must be re-run before this thread counts as verified.`}</Text>
      </SectionMessage>
    );
  }
  return null;
};

const RESULT_OPTIONS = [
  { label: 'Passed', value: 'PASSED' },
  { label: 'Failed', value: 'FAILED' },
];

const IntegrityLine = ({ integrity, what }) => {
  if (!integrity) return null;
  if (!integrity.ok) {
    return (
      <SectionMessage appearance="error" title={`${what} failed its integrity check`}>
        <Text>{`${integrity.reason} The Jira comment history still shows every original record.`}</Text>
      </SectionMessage>
    );
  }
  if (!integrity.sealed) return null;
  return (
    <Inline space="space.100" alignBlock="center">
      <Lozenge appearance="success">{`${what} intact`}</Lozenge>
      <Text size="small" color="color.text.subtle">{`${plural(integrity.sealed, 'record')} hash-chained with SHA-256${integrity.legacy ? `; ${integrity.legacy} older unsealed` : ''}.`}</Text>
    </Inline>
  );
};

/**
 * Re-verification of a test: who re-ran it, with what result and evidence.
 * Clears a suspect flag only with evidence newer than the upstream change.
 */
const ReverifyCard = ({ data, onDone }) => {
  const [result, setResult] = useState(RESULT_OPTIONS[0]);
  const [evidence, setEvidence] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null);
  const { impact, reverifications, buildEvidence } = data;
  const builds = buildEvidence && buildEvidence.available ? buildEvidence.builds : [];

  const record = async (payload, tag) => {
    setBusy(tag);
    setMessage(null);
    const res = /** @type {any} */ (await invoke('recordReverification', payload));
    setBusy('');
    if (res.ok) {
      const r = res.data.record;
      setMessage({ appearance: r.result === 'PASSED' ? 'success' : 'warning', text: `Recorded ${r.result} by ${r.byName || 'you'}${res.data.wasSuspect ? (r.result === 'PASSED' ? '; suspect flag cleared' : '; marked as failed') : ''}.` });
      setEvidence('');
      setNotes('');
      onDone();
    } else setMessage({ appearance: 'error', text: res.error });
  };

  return (
    <Stack space="space.150">
      {impact.suspect ? (
        <Stack space="space.100">
          <Heading size="xsmall">Record the re-run</Heading>
          {builds.length ? (
            <Stack space="space.075">
              <Text size="small">Passing CI builds linked to this test and newer than the change (from the Teamwork Graph):</Text>
              {builds.slice(0, 3).map((b) => (
                <Inline key={b.id} space="space.100" alignBlock="center" shouldWrap>
                  <Lozenge appearance="success">{b.state.toLowerCase()}</Lozenge>
                  <Text>{`${b.name} · ${b.at.replace('T', ' ').slice(0, 16)}`}</Text>
                  <Button onClick={() => record({ buildId: b.id, notes }, b.id)} isDisabled={!!busy}>
                    {busy === b.id ? 'Recording…' : 'Use as evidence'}
                  </Button>
                </Inline>
              ))}
            </Stack>
          ) : null}
          <Inline space="space.100" alignBlock="end" shouldWrap>
            <Stack space="space.050">
              <Label labelFor="rv-result">Result</Label>
              <Select inputId="rv-result" options={RESULT_OPTIONS} value={result} onChange={(v) => setResult(v)} />
            </Stack>
            <Stack space="space.050">
              <Label labelFor="rv-evidence">Evidence (required)</Label>
              <Textfield id="rv-evidence" value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="Test report link, HIL log or build ID" />
            </Stack>
          </Inline>
          <Label labelFor="rv-notes">Notes</Label>
          <TextArea id="rv-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What was re-run against the changed requirement" />
          <Inline>
            <Button appearance="primary" onClick={() => record({ result: result.value, evidence, notes }, 'manual')} isDisabled={!!busy || evidence.trim().length < 4}>
              {busy === 'manual' ? 'Recording…' : 'Record re-run'}
            </Button>
          </Inline>
          <Text size="small" color="color.text.subtle">Recorded with your name and the time, sealed into this test's audit trail and posted as a comment.</Text>
        </Stack>
      ) : null}
      {message ? (
        <SectionMessage appearance={message.appearance}>
          <Text>{message.text}</Text>
        </SectionMessage>
      ) : null}
      {reverifications && reverifications.length ? (
        <Stack space="space.075">
          <Heading size="xsmall">Re-verification history</Heading>
          <IntegrityLine integrity={data.reverificationIntegrity} what="Re-verification trail" />
          <DynamicTable
            head={{ cells: [{ key: 'at', content: 'When' }, { key: 'by', content: 'Who' }, { key: 'r', content: 'Result' }, { key: 'e', content: 'Evidence' }, { key: 'c', content: 'After change to' }] }}
            rows={[...reverifications].reverse().map((r, i) => ({
              key: `v${i}`,
              cells: [
                { key: 'at', content: r.at.replace('T', ' ').slice(0, 16) },
                { key: 'by', content: r.byName || r.by || '—' },
                { key: 'r', content: <ResultLozenge result={r.result} /> },
                { key: 'e', content: `${r.method === 'build' ? 'CI build: ' : ''}${r.evidence}` },
                { key: 'c', content: r.afterChange ? r.afterChange.key : '—' },
              ],
            }))}
          />
        </Stack>
      ) : null}
    </Stack>
  );
};

const ImpactTab = ({ impact }) => (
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
      {impact.gaps.length === 0 ? (
        <Inline space="space.100" alignBlock="center">
          <Lozenge appearance="success">clean</Lozenge>
          <Text>No traceability findings on this item.</Text>
        </Inline>
      ) : (
        impact.gaps.map((g) => (
          <Box key={`${g.ruleId}-${g.key}`}>
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <SeverityLozenge severity={g.severity} />
              <Lozenge>{g.ruleId}</Lozenge>
              <Text>{g.message}</Text>
            </Inline>
            <Text size="small" color="color.text.subtle">
              Fix: {g.fix} · {g.ref}
            </Text>
          </Box>
        ))
      )}
    </Stack>
  </Stack>
);

const ThreadTab = ({ thread, level, decomposed, onChanged }) => (
  <Stack space="space.150">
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
              <AsilLozenge asil={i.asil} decomposedFrom={i.decomposedFrom} />
              <Lozenge appearance={statusAppearance(i.statusCategory)}>{i.status}</Lozenge>
              {i.testFailed ? <Lozenge appearance="removed" isBold>test failed</Lozenge> : null}
              {i.suspect && !i.testFailed ? <Lozenge appearance="moved" isBold>suspect</Lozenge> : null}
            </Inline>
          ))}
        </Stack>
      </Box>
    ))}
    <Heading size="xsmall">Reclassify or add a trace</Heading>
    <ClassifyForm currentLevel={LEVEL_FROM_NAME[level] || null} currentDecomposed={decomposed} onDone={onChanged} />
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
              <Text>No pull requests, commits or deployments are connected to this item. Reference {impact.key} in your branch, commit or PR so the safety case can show what code implements it.</Text>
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
  const [usedDraft, setUsedDraft] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const { impact, records, draft, latestRecord } = data;
  const blockers = impact.gaps.filter((g) => g.severity === 'blocker');

  const submit = async () => {
    setSaving(true);
    setMessage(null);
    const res = /** @type {any} */ (await invoke('recordImpact', { decision: decision && decision.value, rationale, usedDraft }));
    setSaving(false);
    if (res.ok) {
      setMessage({ appearance: 'success', text: `Recorded ${res.data.record.decision.replace(/_/g, ' ')}, sealed ${res.data.record.hash.slice(0, 12)}…. A comment was added to the issue.` });
      setRationale('');
      setDecision(null);
      setUsedDraft(false);
      onRecorded();
    } else {
      setMessage({ appearance: 'error', text: res.error });
    }
  };

  return (
    <Stack space="space.200">
      <Text>
        Record the change impact analysis for this item (ISO 26262-8:2018 clause 8). The decision is sealed into the SafetyThread audit trail and posted as a comment.
        ASIL C/D items cannot be completed through a gated workflow without a current approved record.
      </Text>
      {latestRecord && latestRecord.stale ? (
        <SectionMessage appearance="warning" title="The latest approval is stale">
          <Text>{`It was given on ${latestRecord.at.slice(0, 10)} for a thread that has changed since (this item or a requirement, goal or hazard above it). Record a new impact analysis.`}</Text>
        </SectionMessage>
      ) : null}
      {draft ? (
        <SectionMessage appearance="discovery" title="Draft from the Rovo Safety Assessor (AI)">
          <Stack space="space.100">
            <Text>{draft.text}</Text>
            <Text size="small" color="color.text.subtle">{`Drafted ${draft.at.replace('T', ' ').slice(0, 16)}${draft.requestedByName ? ` at the request of ${draft.requestedByName}` : ''}. Review and edit it; the decision is yours. AI never approves safety decisions.`}</Text>
            <Inline>
              <Button
                onClick={() => {
                  setRationale(draft.text);
                  setUsedDraft(true);
                }}
              >
                Use draft as rationale
              </Button>
            </Inline>
          </Stack>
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
      <IntegrityLine integrity={data.auditIntegrity} what="Audit trail" />
      <DynamicTable
        head={{
          cells: [
            { key: 'at', content: 'When' },
            { key: 'by', content: 'Who' },
            { key: 'd', content: 'Decision' },
            { key: 'a', content: 'ASIL' },
            { key: 'r', content: 'Rationale' },
            { key: 's', content: 'Seal' },
          ],
        }}
        rows={[...records].reverse().map((r, i) => ({
          key: `r${i}`,
          cells: [
            { key: 'at', content: r.at.replace('T', ' ').slice(0, 16) },
            { key: 'by', content: r.byName || r.by || '—' },
            { key: 'd', content: <Lozenge appearance={r.decision === 'REJECTED' ? 'removed' : r.decision === 'APPROVED' ? 'success' : 'moved'}>{r.decision.replace(/_/g, ' ')}</Lozenge> },
            { key: 'a', content: r.highestAsil },
            { key: 'r', content: `${r.rationale}${r.aiDraftAssisted ? ' (AI draft, human-reviewed)' : ''}` },
            { key: 's', content: r.hash ? <Text size="small">{`${r.hash.slice(0, 10)}…`}</Text> : <Text size="small" color="color.text.subtlest">unsealed</Text> },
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
  if (!data.impact.inSafetyScope) return <NotInScope message={data.impact.message} onDone={load} />;
  const { impact } = data;
  const latest = data.latestRecord;

  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center" shouldWrap spread="space-between">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Lozenge appearance="new" isBold>{impact.level}</Lozenge>
          <AsilLozenge asil={impact.asil} decomposedFrom={impact.decomposedFrom} />
          {impact.asilSource === 'inherited' ? <Text size="small" color="color.text.subtle">inherited</Text> : null}
          <Lozenge appearance={impact.riskLevel === 'HIGH' ? 'removed' : impact.riskLevel === 'MEDIUM' ? 'moved' : 'default'}>
            {impact.riskLevel} risk
          </Lozenge>
          {latest && latest.stale ? (
            <Lozenge appearance="moved">impact approval stale</Lozenge>
          ) : latest ? (
            <Lozenge appearance={latest.decision === 'REJECTED' ? 'removed' : 'success'}>impact {latest.decision.replace(/_/g, ' ').toLowerCase()}</Lozenge>
          ) : (
            <Lozenge appearance="moved">impact not assessed</Lozenge>
          )}
          {data.draft && !latest ? <Lozenge appearance="new">AI draft waiting for review</Lozenge> : null}
        </Inline>
        <Button appearance="subtle" onClick={load} isDisabled={state.loading}>
          {state.loading ? 'Refreshing…' : 'Refresh'}
        </Button>
      </Inline>
      <SuspectBanner data={data} />
      {impact.level === 'Verification' && (impact.suspect || (data.reverifications && data.reverifications.length)) ? <ReverifyCard data={data} onDone={load} /> : null}
      <Tabs id="safetythread-tabs">
        <TabList>
          <Tab>Impact</Tab>
          <Tab>Thread</Tab>
          <Tab>Evidence</Tab>
          <Tab>Sign-off</Tab>
        </TabList>
        <TabPanel>
          <Box xcss={tabBody}>
            <ImpactTab impact={impact} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={tabBody}>
            <ThreadTab thread={data.thread} level={impact.level} decomposed={!!impact.decomposedFrom} onChanged={load} />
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
