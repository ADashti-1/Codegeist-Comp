'use strict';

/**
 * End-to-end test of the real backend (resolvers, Rovo/MCP actions, workflow
 * validator) against an in-memory Jira + Teamwork Graph. The backend is bundled
 * with esbuild, aliasing @forge/api and @forge/kvs to the fakes in test/mocks.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const root = path.join(__dirname, '..');
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'safetythread-'));
const outFile = path.join(outDir, 'index.js');
const esbuild = require('esbuild');

esbuild.buildSync({
  entryPoints: [path.join(root, 'src/index.js')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: outFile,
  alias: { '@forge/api': path.join(root, 'test/mocks/forge-api.js'), '@forge/kvs': path.join(root, 'test/mocks/forge-kvs.js') },
  logLevel: 'error',
});

const app = require(outFile);
const fake = require(path.join(root, 'test/mocks/forge-api.js'));

// Resolver definitions are invoked through @forge/resolver's handler.
const callResolver = (functionKey, payload, extension) =>
  app.resolverHandler(
    { call: { functionKey, payload: payload || {} }, context: { cloudId: 'cloud-1', extension } },
    { principal: { accountId: fake.__state.me.accountId } },
  );

let keys;

test('seed demo creates the AEB safety case and is idempotent', async () => {
  fake.__reset();
  const r = await callResolver('seedDemo', {}, { project: { key: 'AEB' } });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.data.created, 19);
  assert.equal(r.data.links, 18);
  keys = r.data.keys;
  assert.equal(r.data.flagship, keys['IMPL-2']);
  assert.equal(fake.__state.issues.get(keys['SG-1']).cat, 'done');
  assert.equal(fake.__state.issues.get(keys['IMPL-2']).cat, 'indeterminate');
  assert.equal(fake.__state.issues.get(keys['FSR-4']).cat, 'new');
  const again = await callResolver('seedDemo', {}, { project: { key: 'AEB' } });
  assert.equal(again.data.created, 0);
  assert.equal(again.data.alreadyPresent, 19);
});

test('seed demo resumes an interrupted run without duplicating issues or links', async () => {
  // Uses its own project (RES) so the AEB data the later tests rely on is untouched.
  fake.__state.linkCount = 0;
  const first = await callResolver('seedDemo', {}, { project: { key: 'RES' } });
  assert.equal(first.ok, true, first.error);
  assert.equal(fake.__state.linkCount, 18);
  const k = first.data.keys;
  const res = () => [...fake.__state.issues.values()].filter((i) => i.project === 'RES');
  // Simulate the production failure: all issues created, linking stopped half way, no transitions.
  for (const i of res()) i.cat = 'new';
  const cut = new Set([k['IMPL-2'], k['TEST-2'], k['TSR-1'], k['TEST-3']]);
  for (const i of res()) {
    if (cut.has(i.key)) i.links = [];
    else i.links = i.links.filter((x) => !cut.has(x));
  }
  fake.__state.issues.delete(k['TEST-3']);

  const again = await callResolver('seedDemo', {}, { project: { key: 'RES' } });
  assert.equal(again.ok, true, again.error);
  assert.equal(again.data.created, 1);
  assert.equal(again.data.resumed, true);
  assert.equal(res().length, 19);
  const totalLinks = res().reduce((n, i) => n + i.links.length, 0) / 2;
  assert.equal(totalLinks, 18);
  assert.equal(new Set(fake.__state.issues.get(again.data.flagship).links).size, fake.__state.issues.get(again.data.flagship).links.length);
  assert.equal(fake.__state.issues.get(again.data.keys['SG-1']).cat, 'done');
  assert.equal(fake.__state.issues.get(again.data.flagship).cat, 'indeterminate');

  const third = await callResolver('seedDemo', {}, { project: { key: 'RES' } });
  assert.equal(third.data.alreadyPresent, 19);
  assert.equal(third.data.flagship, again.data.flagship);
});

test('bring your own data: classify plain issues into a thread from the panel', async () => {
  // A project with no demo data: two ordinary Jira issues, no labels, no links.
  const mk = (n, summary, labels = []) => {
    const key = `BYO-${n}`;
    fake.__state.issues.set(key, { id: String(90000 + n), key, project: 'BYO', summary, labels, cat: 'new', type: 'Task', links: [] });
    return key;
  };
  const goal = mk(1, 'Steering must not apply unintended torque');
  const req = mk(2, 'Limit LKA torque to 3 Nm', ['customer-req']);
  const panel = (fn, key, payload) => callResolver(fn, payload, { issue: { key } });

  const before = await panel('getIssueAnalysis', goal);
  assert.equal(before.data.impact.inSafetyScope, false);

  const g = await panel('classifyIssue', goal, { level: 'SG', asil: 'C' });
  assert.equal(g.ok, true, g.error);
  assert.deepEqual(fake.__state.issues.get(goal).labels.sort(), ['asil-c', 'fusa-safety-goal']);

  const candidates = await panel('getTraceCandidates', req);
  assert.equal(candidates.ok, true, candidates.error);
  assert.deepEqual(candidates.data.map((c) => `${c.level} ${c.key} ${c.asil}`), [`SG ${goal} C`]);

  const r = await panel('classifyIssue', req, { level: 'FSR', asil: '', traceTo: goal });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.data.linked, true);
  assert.deepEqual(fake.__state.issues.get(req).labels.sort(), ['customer-req', 'fusa-fsr']); // unrelated labels kept
  const after = await panel('getIssueAnalysis', req);
  assert.equal(after.data.impact.inSafetyScope, true);
  assert.equal(after.data.impact.asil, 'C'); // inherited from the goal
  assert.equal(after.data.impact.asilSource, 'inherited');

  // Reclassifying replaces the level label instead of stacking a second one; re-tracing does not duplicate the link.
  const again = await panel('classifyIssue', req, { level: 'TSR', traceTo: goal });
  assert.equal(again.data.linked, false);
  assert.deepEqual(fake.__state.issues.get(req).labels.sort(), ['customer-req', 'fusa-tsr']);
  assert.equal(fake.__state.issues.get(req).links.length, 1);

  // Bad input is a clear user error, not a crash.
  assert.match((await panel('classifyIssue', req, { level: 'BOGUS' })).error, /Choose a lifecycle level/);
  assert.match((await panel('classifyIssue', req, { level: 'TSR', traceTo: req })).error, /cannot trace to itself/);
  assert.match((await panel('classifyIssue', req, { level: 'TSR', asil: 'E' })).error, /ASIL must be/);
});

test('project readiness through the resolver', async () => {
  const r = await callResolver('getProjectReadiness', {}, { project: { key: 'AEB' } });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.data.verdict, 'NOT_READY');
  assert.equal(r.data.totalItems, 19);
  assert.equal(r.data.matrix.length, 2);
  assert.ok(r.data.gaps.some((g) => g.ruleId === 'ASIL-001'));
});

test('issue panel analysis with Teamwork Graph unavailable degrades gracefully', async () => {
  fake.__state.twgMode = 'error';
  const r = await callResolver('getIssueAnalysis', {}, { issue: { key: keys['IMPL-2'] } });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.data.impact.highestAsil, 'D');
  assert.equal(r.data.graphContext.evidence.available, false);
  assert.equal(r.data.graphContext.independence.status, 'NO_AUTHOR');
});

test('Teamwork Graph evidence, goals and independence when available', async () => {
  fake.__state.twgMode = 'ok';
  fake.__state.issues.get(keys['IMPL-2']).assignee = { accountId: 'user-author', displayName: 'Alex Author' };
  const r = await callResolver('getIssueAnalysis', {}, { issue: { key: keys['IMPL-2'] } });
  const g = r.data.graphContext;
  assert.equal(g.evidence.available, true);
  assert.equal(g.evidence.counts.pullRequests, 1);
  assert.equal(g.evidence.pullRequests[0].repository, 'brake-ecu-fw');
  assert.equal(g.evidence.deployed, true);
  assert.equal(g.goals.goals[0].name, 'Euro NCAP 2026 5-star AEB');
  // Reviewer and author are both in "Brake Control" -> ASIL D independence violation.
  assert.equal(g.independence.status, 'VIOLATION');
  assert.deepEqual(g.independence.sharedTeams.map((t) => t.name), ['Brake Control']);
});

test('Rovo/MCP actions return LLM-friendly results', async () => {
  const impact = await app.analyzeChangeImpactAction({ issueKey: keys['IMPL-2'].toLowerCase(), context: { cloudId: 'cloud-1' } }, {});
  assert.equal(impact.highestAsilInThread, 'D');
  assert.ok(impact.testsToReRun.some((t) => t.includes('FAILED')));

  const ctxImpact = await app.analyzeChangeImpactAction({ context: { cloudId: 'cloud-1', jira: { issueKey: keys['TSR-2'] } } }, {});
  assert.equal(ctxImpact.lifecycleLevel, 'Technical Safety Req');

  const thread = await app.getSafetyThreadAction({ issueKey: keys['TSR-2'] });
  assert.ok(thread.thread['Safety Goal'][0].includes(keys['SG-1']));

  const gaps = await app.findTraceabilityGapsAction({ projectKey: 'aeb', minAsil: 'ASIL D' });
  assert.ok(gaps.findingCount > 0);
  assert.ok(gaps.findings.every((f) => f.asil === 'D'));

  const ready = await app.assessReleaseReadinessAction({ projectKey: 'AEB' });
  assert.equal(ready.verdict, 'NOT_READY');

  const ev = await app.getSafetyEvidenceAction({ issueKey: keys['IMPL-2'], context: { cloudId: 'cloud-1' } });
  assert.equal(ev.developmentEvidence.counts.deployments, 1);

  const bad = await app.analyzeChangeImpactAction({ issueKey: 'not a key' }, {});
  assert.match(bad.error, /not a valid Jira issue key/);

  const missing = await app.analyzeChangeImpactAction({}, {});
  assert.match(missing.error, /which Jira issue/);

  const outside = await app.getSafetyThreadAction({ issueKey: 'OTHER-1' });
  assert.equal(outside.inSafetyScope, false);
});

test('workflow gate blocks ASIL D implementation until impact analysis is approved', async () => {
  const before = await app.safetyGateValidator({ issue: { key: keys['IMPL-2'] } });
  assert.equal(before.result, false);
  assert.match(before.errorMessage, /Record an approved change impact analysis/);

  // Blocker findings on an ASIL item block regardless.
  const tsr2 = await app.safetyGateValidator({ issue: { key: keys['TSR-2'] } });
  assert.equal(tsr2.result, false);
  assert.match(tsr2.errorMessage, /VER-002/);

  // QM / unrelated issue passes.
  const other = await app.safetyGateValidator({ issue: { key: 'OTHER-1' } });
  assert.equal(other.result, true);
});

test('self-approval of ASIL D is refused; independent approval records and unlocks the gate', async () => {
  fake.__state.me = { accountId: 'user-author', displayName: 'Alex Author' };
  const self = await app.recordImpactAnalysisAction({ issueKey: keys['IMPL-2'], decision: 'approved', rationale: 'looks fine' }, {});
  assert.match(self.error, /Self-approval blocked/);

  fake.__state.me = { accountId: 'user-assessor', displayName: 'Sam Assessor' };
  const badDecision = await app.recordImpactAnalysisAction({ issueKey: keys['IMPL-2'], decision: 'maybe', rationale: 'x' }, {});
  assert.match(badDecision.error, /Decision must be one of/);

  const r = await callResolver('recordImpact', { decision: 'APPROVED_WITH_CONDITIONS', rationale: 'Re-run TEST-2 HIL after fix' }, { issue: { key: keys['IMPL-2'] } });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.data.record.byName, 'Sam Assessor');
  assert.ok(fake.__state.comments.some((c) => c.key === keys['IMPL-2'] && JSON.stringify(c.body).includes('APPROVED WITH CONDITIONS')));
  assert.ok(fake.__state.issues.get(keys['IMPL-2']).labels.includes('fusa-impact-assessed'));

  const after = await app.safetyGateValidator({ issue: { key: keys['IMPL-2'] } });
  assert.equal(after.result, true);

  const panel = await callResolver('getIssueAnalysis', {}, { issue: { key: keys['IMPL-2'] } });
  assert.equal(panel.data.records.length, 1);
  assert.equal(panel.data.latestRecord.decision, 'APPROVED_WITH_CONDITIONS');
});

test('fix version scoping keeps the release items and their thread', async () => {
  fake.__state.issues.get(keys['IMPL-3']).fixVersions = ['HMI 1.0'];
  const r = await app.assessReleaseReadinessAction({ projectKey: 'AEB', fixVersion: 'HMI 1.0' });
  // IMPL-3 thread: TSR-3 -> FSR-3 -> SG-2 -> HAZ-2 and TEST-3; plus SG-2's other child FSR-4 via the walk.
  assert.ok(r.safetyGoals.length === 1 && r.safetyGoals[0].includes(keys['SG-2']));
});

test('unknown linked keys are skipped, not fatal', async () => {
  fake.__state.issues.get(keys['TSR-1']).links.push('GONE-404');
  const r = await callResolver('getIssueAnalysis', {}, { issue: { key: keys['TSR-1'] } });
  assert.equal(r.ok, true, r.error);
});

test('suspect links: editing a requirement flags its passed tests live, re-running clears them', async () => {
  const test1 = keys['TEST-1'];
  const fsr1 = keys['FSR-1'];
  const commentsBefore = fake.__state.comments.length;

  // Housekeeping edits are ignored.
  const noise = await app.onIssueUpdated({ issue: { key: fsr1 }, changelog: { items: [{ field: 'assignee' }, { field: 'Link' }] } });
  assert.equal(noise.skipped, 'no relevant change');

  // A content change to FSR-1 (ASIL D thread) invalidates TEST-1, which had passed.
  const r = await app.onIssueUpdated({ issue: { key: fsr1 }, atlassianId: 'user-author', changelog: { items: [{ field: 'summary', fromString: 'old', toString: 'new' }] } });
  assert.deepEqual(r.flagged, [test1]);
  assert.ok(fake.__state.issues.get(test1).labels.includes('fusa-suspect'));
  assert.ok(fake.__state.comments.slice(commentsBefore).some((c) => c.key === test1 && JSON.stringify(c.body).includes('verification is now suspect')));

  // Firing the same event again does not flag twice.
  const again = await app.onIssueUpdated({ issue: { key: fsr1 }, changelog: { items: [{ field: 'description' }] } });
  assert.deepEqual(again.flagged, []);

  // Everywhere the evidence is now treated as invalid.
  const panel = await callResolver('getIssueAnalysis', {}, { issue: { key: test1 } });
  assert.equal(panel.data.impact.suspect, true);
  assert.equal(panel.data.suspectInfo.source.key, fsr1);
  const up = await callResolver('getIssueAnalysis', {}, { issue: { key: keys['TSR-1'] } });
  assert.deepEqual(up.data.suspectDownstream, [test1]);
  const gate = await app.safetyGateValidator({ issue: { key: keys['TSR-1'] } });
  assert.equal(gate.result, false);
  assert.match(gate.errorMessage, /VER-004/);
  const ready = await callResolver('getProjectReadiness', {}, { project: { key: 'AEB' } });
  assert.equal(ready.data.tests.suspect, 1);
  const gaps = await app.findTraceabilityGapsAction({ projectKey: 'AEB' });
  assert.ok(gaps.findings.some((f) => f.rule === 'VER-004' && /ISO 26262-8/.test(f.isoReference)));

  // A test edit that is not a re-run keeps the flag.
  const keep = await app.onIssueUpdated({ issue: { key: test1 }, changelog: { items: [{ field: 'summary' }] } });
  assert.ok(keep.skipped);
  assert.ok(fake.__state.issues.get(test1).labels.includes('fusa-suspect'));

  // Re-run: In Progress then Done again clears the flag.
  fake.__state.issues.get(test1).cat = 'indeterminate';
  const mid = await app.onIssueUpdated({ issue: { key: test1 }, changelog: { items: [{ field: 'status' }] } });
  assert.ok(mid.skipped);
  fake.__state.issues.get(test1).cat = 'done';
  const cleared = await app.onIssueUpdated({ issue: { key: test1 }, changelog: { items: [{ field: 'status' }] } });
  assert.deepEqual(cleared.cleared, [test1]);
  assert.ok(!fake.__state.issues.get(test1).labels.includes('fusa-suspect'));
  const after = await callResolver('getIssueAnalysis', {}, { issue: { key: test1 } });
  assert.equal(after.data.impact.suspect, false);
  assert.equal(after.data.suspectInfo, null);
});

test('trigger never throws, even on malformed events', async () => {
  assert.equal((await app.onIssueUpdated(undefined)).skipped, 'no issue key');
  assert.equal((await app.onIssueUpdated({ issue: { key: 'OTHER-1' }, changelog: { items: [{ field: 'summary' }] } })).skipped, 'not in a safety thread');
});
