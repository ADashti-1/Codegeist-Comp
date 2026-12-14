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
// Same Map the bundled app uses (shared through globalThis).
const kvsStore = require(path.join(root, 'test/mocks/forge-kvs.js')).__store;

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

  // Declaring an ASIL decomposition adds asil-decomposed; undeclaring removes only that label.
  await panel('classifyIssue', req, { level: 'TSR', asil: 'B', decomposed: true });
  assert.deepEqual(fake.__state.issues.get(req).labels.sort(), ['asil-b', 'asil-decomposed', 'customer-req', 'fusa-tsr']);
  const dec = await panel('getIssueAnalysis', req);
  assert.equal(dec.data.impact.decomposedFrom, 'C');
  await panel('classifyIssue', req, { level: 'TSR', asil: '', decomposed: false });
  assert.deepEqual(fake.__state.issues.get(req).labels.sort(), ['asil-b', 'customer-req', 'fusa-tsr']);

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

test('Rovo drafts the impact analysis but can never record a decision', async () => {
  // There is no action through which the agent could approve or reject.
  assert.equal(app.recordImpactAnalysisAction, undefined);
  const short = await app.draftImpactAnalysisAction({ issueKey: keys['IMPL-2'], draft: 'ok' });
  assert.match(short.error, /too short/);
  const outside = await app.draftImpactAnalysisAction({ issueKey: 'OTHER-1', draft: 'A draft that is long enough to be saved here.' });
  assert.ok(outside.error);

  const text = 'Touches ASIL D goal SG-1 via TSR-1/TSR-2. TEST-2 failed: a reviewer could consider approval only with the condition that TEST-2 passes on HIL.';
  const r = await app.draftImpactAnalysisAction({ issueKey: keys['IMPL-2'], draft: text, approve: true, decision: 'APPROVED' });
  assert.equal(r.savedAsDraft, true);
  assert.match(r.note, /NOT a decision/);
  assert.ok(!fake.__state.issues.get(keys['IMPL-2']).labels.includes('fusa-impact-assessed'));

  const panel = await callResolver('getIssueAnalysis', {}, { issue: { key: keys['IMPL-2'] } });
  assert.equal(panel.data.draft.text, text);
  assert.equal(panel.data.records.length, 0);
  assert.equal(panel.data.latestRecord, null);
  // Still gated: a draft is not an approval.
  assert.equal((await app.safetyGateValidator({ issue: { key: keys['IMPL-2'] } })).result, false);
});

test('self-approval of ASIL D is refused; independent sign-off is sealed and unlocks the gate', async () => {
  fake.__state.me = { accountId: 'user-author', displayName: 'Alex Author' };
  const self = await callResolver('recordImpact', { decision: 'approved', rationale: 'looks fine' }, { issue: { key: keys['IMPL-2'] } });
  assert.match(self.error, /Self-approval blocked/);

  fake.__state.me = { accountId: 'user-assessor', displayName: 'Sam Assessor' };
  const badDecision = await callResolver('recordImpact', { decision: 'maybe', rationale: 'x' }, { issue: { key: keys['IMPL-2'] } });
  assert.match(badDecision.error, /Decision must be one of/);

  const r = await callResolver('recordImpact', { decision: 'APPROVED_WITH_CONDITIONS', rationale: 'Re-run TEST-2 HIL after fix' }, { issue: { key: keys['IMPL-2'] } });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.data.record.byName, 'Sam Assessor');
  assert.equal(r.data.record.aiDraftAssisted, true); // the Rovo draft was in front of the signer
  assert.match(r.data.record.hash, /^[0-9a-f]{64}$/);
  assert.equal(r.data.record.prevHash, 'GENESIS');
  assert.match(r.data.record.threadDigest, /^[0-9a-f]{64}$/);
  const comment = fake.__state.comments.filter((c) => c.key === keys['IMPL-2']).pop();
  assert.ok(JSON.stringify(comment.body).includes('APPROVED WITH CONDITIONS'));
  assert.ok(JSON.stringify(comment.body).includes('drafted by the Rovo Safety Assessor (AI) and reviewed'));
  assert.ok(fake.__state.issues.get(keys['IMPL-2']).labels.includes('fusa-impact-assessed'));

  const after = await app.safetyGateValidator({ issue: { key: keys['IMPL-2'] } });
  assert.equal(after.result, true);

  const panel = await callResolver('getIssueAnalysis', {}, { issue: { key: keys['IMPL-2'] } });
  assert.equal(panel.data.records.length, 1);
  assert.equal(panel.data.latestRecord.decision, 'APPROVED_WITH_CONDITIONS');
  assert.equal(panel.data.latestRecord.stale, false);
  assert.equal(panel.data.draft, null); // consumed by the sign-off
  assert.deepEqual([panel.data.auditIntegrity.ok, panel.data.auditIntegrity.sealed], [true, 1]);
});

test('sign-offs are tamper-evident and go stale when the analysed thread changes', async () => {
  const impl = keys['IMPL-2'];
  const second = await callResolver('recordImpact', { decision: 'APPROVED', rationale: 'TEST-2 re-run passed on HIL rig 3' }, { issue: { key: impl } });
  assert.equal(second.ok, true, second.error);
  const chain = JSON.parse(kvsStore.get(`impact:${impl}`));
  assert.equal(chain[1].prevHash, chain[0].hash);

  // Someone edits the stored decision directly: the chain no longer verifies.
  const original = kvsStore.get(`impact:${impl}`);
  const forged = JSON.parse(original);
  forged[0].decision = 'APPROVED';
  kvsStore.set(`impact:${impl}`, JSON.stringify(forged));
  const panel = await callResolver('getIssueAnalysis', {}, { issue: { key: impl } });
  assert.equal(panel.data.auditIntegrity.ok, false);
  assert.match(panel.data.auditIntegrity.reason, /Record 1 was changed after it was sealed/);
  const gate = await app.safetyGateValidator({ issue: { key: impl } });
  assert.equal(gate.result, false);
  assert.match(gate.errorMessage, /integrity check/);
  assert.match((await callResolver('recordImpact', { decision: 'APPROVED', rationale: 'again' }, { issue: { key: impl } })).error, /integrity check/);

  // Deleting a record is detected too.
  kvsStore.set(`impact:${impl}`, JSON.stringify([JSON.parse(original)[1]]));
  assert.equal((await callResolver('getIssueAnalysis', {}, { issue: { key: impl } })).data.auditIntegrity.ok, true, 'a trimmed head is allowed');
  kvsStore.set(`impact:${impl}`, JSON.stringify([JSON.parse(original)[0], { ...JSON.parse(original)[1], prevHash: 'x' }]));
  assert.equal((await callResolver('getIssueAnalysis', {}, { issue: { key: impl } })).data.auditIntegrity.ok, false);
  kvsStore.set(`impact:${impl}`, original);

  // The requirement the approval was based on changes: the approval is stale and the gate closes again.
  const fsr = fake.__state.issues.get(keys['FSR-2']); // IMPL-2 -> TSR-2 -> FSR-2 -> SG-1
  const was = fsr.summary;
  fsr.summary = `${was} within 150 ms`;
  const stale = await callResolver('getIssueAnalysis', {}, { issue: { key: impl } });
  assert.equal(stale.data.latestRecord.stale, true);
  const staleGate = await app.safetyGateValidator({ issue: { key: impl } });
  assert.equal(staleGate.result, false);
  assert.match(staleGate.errorMessage, /predates a change/);
  // Content-based: reverting the change makes the approval current again.
  fsr.summary = was;
  assert.equal((await app.safetyGateValidator({ issue: { key: impl } })).result, true);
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

  // Moving it to Done again is NOT enough: there is no evidence newer than the change.
  fake.__state.issues.get(test1).cat = 'indeterminate';
  const mid = await app.onIssueUpdated({ issue: { key: test1 }, changelog: { items: [{ field: 'status' }] } });
  assert.ok(mid.skipped);
  fake.__state.issues.get(test1).cat = 'done';
  const kept = await app.onIssueUpdated({ issue: { key: test1 }, changelog: { items: [{ field: 'status' }] } });
  assert.deepEqual(kept.kept, [test1]);
  assert.ok(fake.__state.issues.get(test1).labels.includes('fusa-suspect'));
  const told = fake.__state.comments.filter((c) => c.key === test1 && JSON.stringify(c.body).includes('a status change is not evidence'));
  assert.equal(told.length, 1);
  await app.onIssueUpdated({ issue: { key: test1 }, changelog: { items: [{ field: 'status' }] } });
  assert.equal(fake.__state.comments.filter((c) => c.key === test1 && JSON.stringify(c.body).includes('a status change is not evidence')).length, 1, 'told once, not on every move');

  // Recording the re-run needs evidence; identity comes from the platform.
  fake.__state.me = { accountId: 'user-tester', displayName: 'Tara Tester' };
  assert.match((await callResolver('recordReverification', { result: 'PASSED', evidence: '' }, { issue: { key: test1 } })).error, /Give the evidence/);
  assert.match((await callResolver('recordReverification', { result: 'OK', evidence: 'HIL-7781' }, { issue: { key: test1 } })).error, /PASSED or FAILED/);
  assert.match((await callResolver('recordReverification', { result: 'PASSED', evidence: 'HIL-7781' }, { issue: { key: keys['FSR-1'] } })).error, /not a verification item/);
  const rv = await callResolver('recordReverification', { result: 'PASSED', evidence: 'HIL run 7781 (rig 3) report', notes: 'Threshold 0.25 g confirmed' }, { issue: { key: test1 } });
  assert.equal(rv.ok, true, rv.error);
  assert.equal(rv.data.record.byName, 'Tara Tester');
  assert.equal(rv.data.record.afterChange.key, fsr1);
  assert.ok(!fake.__state.issues.get(test1).labels.includes('fusa-suspect'));
  const done = fake.__state.comments.filter((c) => c.key === test1).pop();
  assert.ok(JSON.stringify(done.body).includes('HIL run 7781'));
  assert.ok(JSON.stringify(done.body).includes('Tara Tester'));
  const after = await callResolver('getIssueAnalysis', {}, { issue: { key: test1 } });
  assert.equal(after.data.impact.suspect, false);
  assert.equal(after.data.suspectInfo, null);
  assert.equal(after.data.reverifications.length, 1);
  assert.equal(after.data.reverificationIntegrity.ok, true);
});

test('suspect links: only a passing CI build newer than the change can serve as build evidence', async () => {
  const test1 = keys['TEST-1'];
  const id = fake.__state.issues.get(test1).id;
  const flagged = await app.onIssueUpdated({ issue: { key: keys['FSR-1'] }, changelog: { items: [{ field: 'description' }] } });
  assert.deepEqual(flagged.flagged, [test1]);
  const future = new Date(Date.now() + 60000).toISOString();
  fake.__state.builds[id] = [
    { id: 'b-old', displayName: 'aeb-hil #41', state: 'SUCCESSFUL', lastUpdated: '2020-01-01T00:00:00Z', url: 'https://ci.example/41' },
    { id: 'b-fail', displayName: 'aeb-hil #42', state: 'FAILED', lastUpdated: future, url: null },
    { id: 'b-new', displayName: 'aeb-hil #43', state: 'SUCCESSFUL', lastUpdated: future, url: 'https://ci.example/43' },
  ];
  // The panel offers only the qualifying build.
  const panel = await callResolver('getIssueAnalysis', {}, { issue: { key: test1 } });
  assert.equal(panel.data.buildEvidence.available, true);
  assert.deepEqual(panel.data.buildEvidence.builds.map((b) => b.id), ['b-new']);

  // The server re-checks a build ID instead of trusting the client.
  const old = await callResolver('recordReverification', { buildId: 'b-old' }, { issue: { key: test1 } });
  assert.match(old.error, /not a passing build newer than the change/);
  const failed = await callResolver('recordReverification', { buildId: 'b-fail', result: 'PASSED' }, { issue: { key: test1 } });
  assert.match(failed.error, /not a passing build newer than the change/);
  assert.ok(fake.__state.issues.get(test1).labels.includes('fusa-suspect'));

  fake.__state.me = { accountId: 'user-tester', displayName: 'Tara Tester' };
  const ok = await callResolver('recordReverification', { buildId: 'b-new', notes: 'Nightly HIL regression' }, { issue: { key: test1 } });
  assert.equal(ok.ok, true, ok.error);
  assert.equal(ok.data.record.method, 'build');
  assert.equal(ok.data.record.result, 'PASSED');
  assert.match(ok.data.record.evidence, /aeb-hil #43 SUCCESSFUL .*ci\.example\/43/);
  assert.equal(ok.data.record.byName, 'Tara Tester'); // a person still owns the decision to use it
  assert.ok(!fake.__state.issues.get(test1).labels.includes('fusa-suspect'));
  const after = await callResolver('getIssueAnalysis', {}, { issue: { key: test1 } });
  assert.equal(after.data.buildEvidence, null);
  assert.deepEqual(after.data.reverifications.map((r) => r.method), ['manual', 'build']);
  assert.equal(after.data.reverifications[1].prevHash, after.data.reverifications[0].hash);
  assert.equal(after.data.reverificationIntegrity.ok, true);
});

test('a FAILED re-run turns the suspect flag into a failed test', async () => {
  const test1 = keys['TEST-1'];
  await app.onIssueUpdated({ issue: { key: keys['FSR-1'] }, changelog: { items: [{ field: 'summary' }] } });
  assert.ok(fake.__state.issues.get(test1).labels.includes('fusa-suspect'));
  const r = await callResolver('recordReverification', { result: 'FAILED', evidence: 'HIL run 7790: braked at 0.31 g' }, { issue: { key: test1 } });
  assert.equal(r.ok, true, r.error);
  const labels = fake.__state.issues.get(test1).labels;
  assert.ok(labels.includes('test-failed') && !labels.includes('fusa-suspect'));
  const ready = await callResolver('getProjectReadiness', {}, { project: { key: 'AEB' } });
  assert.ok(ready.data.gaps.some((g) => g.ruleId === 'VER-002' && g.key === keys['TSR-1']));
  // Passing again restores it.
  await callResolver('recordReverification', { result: 'PASSED', evidence: 'HIL run 7795 after fix' }, { issue: { key: test1 } });
  assert.ok(!fake.__state.issues.get(test1).labels.includes('test-failed'));
});

test('readiness explains its score and puts the verdict on blockers', async () => {
  const r = await callResolver('getProjectReadiness', {}, { project: { key: 'AEB' } });
  assert.equal(r.data.verdict, 'NOT_READY');
  assert.match(r.data.verdictReason, /whatever the health score/);
  assert.equal(r.data.scoreBreakdown.score, r.data.score);
  const rovo = await app.assessReleaseReadinessAction({ projectKey: 'AEB' });
  assert.match(rovo.howTheScoreIsCalculated, /verdict depends only on open findings/);
  assert.equal(rovo.traceabilityHealthScore, r.data.score);
});

test('release baselines are frozen, sealed and chained; Confluence publishing only when available', async () => {
  fake.__state.me = { accountId: 'user-assessor', displayName: 'Sam Assessor' };
  const proj = { project: { key: 'AEB' } };
  assert.match((await callResolver('createBaseline', { label: '  ' }, proj)).error, /Give the baseline a name/);
  const b1 = await callResolver('createBaseline', { label: 'AEB 2.3 RC1' }, proj);
  assert.equal(b1.ok, true, b1.error);
  assert.equal(b1.data.verdict, 'NOT_READY');
  assert.match(b1.data.contentHash, /^[0-9a-f]{64}$/);
  const b2 = await callResolver('createBaseline', { label: 'AEB 2.3 RC2' }, proj);
  assert.notEqual(b2.data.id, b1.data.id);

  const list = await callResolver('listBaselines', {}, proj);
  assert.deepEqual(list.data.baselines.map((b) => b.label), ['AEB 2.3 RC2', 'AEB 2.3 RC1']);
  assert.equal(list.data.confluence.available, false); // this site has no Confluence
  assert.match(list.data.toolNote, /ISO 26262-8:2018 clause 11/);

  const full = await callResolver('getBaseline', { id: b2.data.id }, proj);
  assert.equal(full.data.sealIntact, true);
  assert.equal(full.data.prevBaselineHash, b1.data.contentHash);
  assert.ok(full.data.signOffs.some((s) => s.key === keys['IMPL-2'] && s.decision === 'APPROVED' && s.seal));
  assert.ok(full.data.findings.length > 0 && full.data.items.length === 19);

  // A frozen baseline does not move when Jira changes, and tampering with it is detected.
  fake.__state.issues.get(keys['HAZ-3']).summary = 'renamed later';
  const again = await callResolver('getBaseline', { id: b2.data.id }, proj);
  assert.ok(!again.data.items.some((i) => i.summary === 'renamed later'));
  const stored = JSON.parse(kvsStore.get(`baseline:AEB:${b2.data.id}`));
  kvsStore.set(`baseline:AEB:${b2.data.id}`, JSON.stringify({ ...stored, verdict: 'READY' }));
  assert.equal((await callResolver('getBaseline', { id: b2.data.id }, proj)).data.sealIntact, false);
  fake.__state.confluenceMode = 'ok';
  assert.match((await callResolver('publishBaseline', { id: b2.data.id, spaceId: '777' }, proj)).error, /integrity check/);
  kvsStore.set(`baseline:AEB:${b2.data.id}`, JSON.stringify(stored));

  // With Confluence on the site: publish a storage-format page and remember its link.
  const withConf = await callResolver('listBaselines', {}, proj);
  assert.equal(withConf.data.confluence.available, true);
  assert.deepEqual(withConf.data.confluence.spaces.map((s) => s.key), ['FUSA']);
  assert.match((await callResolver('publishBaseline', { id: b2.data.id }, proj)).error, /Choose a Confluence space/);
  const pub = await callResolver('publishBaseline', { id: b2.data.id, spaceId: '777' }, proj);
  assert.equal(pub.ok, true, pub.error);
  assert.match(pub.data.url, /\/wiki\/spaces\/FUSA\/pages\//);
  const page = fake.__state.pages[0];
  assert.equal(page.spaceId, '777');
  assert.equal(page.body.representation, 'storage');
  for (const s of ['Traceability by safety goal', 'How the health score is calculated', stored.contentHash, 'ISO 26262-8:2018 clause 11', 'ac:name="status"']) assert.ok(page.body.value.includes(s), s);
  assert.ok(!/<script/i.test(page.body.value));
  const listed = await callResolver('listBaselines', {}, proj);
  assert.equal(listed.data.baselines[0].confluenceUrl, pub.data.url);
  fake.__state.confluenceMode = 'none';
});

test('scale: a 1,000-item safety case is assessed with a bounded number of Jira requests', async () => {
  // 50 safety goals, each with a hazard, 4 FSRs, 4 TSRs, 4 unlabelled code items and 6 tests: 1,000 items.
  const P = 'BIG';
  let n = 0;
  const add = (labels, summary) => {
    n += 1;
    const key = `${P}-${n}`;
    fake.__state.issues.set(key, { id: String(500000 + n), key, project: P, summary, labels, cat: 'done', type: 'Task', links: [] });
    return key;
  };
  const link = (a, b) => {
    fake.__state.issues.get(a).links.push(b);
    fake.__state.issues.get(b).links.push(a);
  };
  const asils = ['d', 'c', 'b', 'a', 'qm'];
  let someImpl;
  for (let g = 0; g < 50; g += 1) {
    const haz = add(['fusa-hazard'], `Hazard ${g}`);
    const sg = add(['fusa-safety-goal', `asil-${asils[g % 5]}`], `Safety goal ${g}`);
    link(haz, sg);
    for (let f = 0; f < 4; f += 1) {
      const fsr = add(['fusa-fsr'], `FSR ${g}.${f}`);
      link(sg, fsr);
      const tsr = add(['fusa-tsr'], `TSR ${g}.${f}`);
      link(fsr, tsr);
      const impl = add([], `Code ${g}.${f}`); // found through its links, like real work items
      link(tsr, impl);
      someImpl = someImpl || impl;
      const t1 = add(['fusa-test'], `HIL test ${g}.${f}`);
      link(tsr, t1);
      link(impl, t1);
      if (f < 2) {
        const t2 = add(['fusa-test', ...(g % 7 === 0 ? ['test-failed'] : [])], `Vehicle test ${g}.${f}`);
        link(fsr, t2);
      }
    }
  }
  assert.equal(n, 1000);

  const before = fake.__state.calls.length;
  const t0 = process.hrtime.bigint();
  const r = await callResolver('getProjectReadiness', {}, { project: { key: P } });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const requests = fake.__state.calls.length - before;
  assert.equal(r.ok, true, r.error);
  assert.equal(r.data.totalItems, 1000);
  assert.equal(r.data.timing.capped, false);
  assert.equal(r.data.matrix.length, 50);
  assert.ok(r.data.blockers > 0); // the seeded failed tests
  // 800 labelled items in 8 pages of 100, then the 200 linked code items in 4 batches of 50.
  assert.equal(requests, 12);
  assert.ok(ms < 5000, `took ${ms} ms`);

  const p0 = fake.__state.calls.length;
  const panel = await callResolver('getIssueAnalysis', {}, { issue: { key: someImpl } });
  assert.equal(panel.ok, true, panel.error);
  assert.equal(panel.data.impact.highestAsil, 'D');

  const b = await callResolver('createBaseline', { label: 'Scale baseline' }, { project: { key: P } });
  assert.equal(b.ok, true, b.error);
  assert.ok(kvsStore.get(`baseline:${P}:${b.data.id}`).length < 240 * 1024, 'fits a Forge KVS value');

  console.log(
    `[scale] ${r.data.totalItems} items: cockpit ${ms.toFixed(0)} ms in-process with ${requests} Jira requests (rules ${r.data.timing.analyseMs} ms); issue panel ${fake.__state.calls.length - p0} requests.`,
  );
});

test('trigger never throws, even on malformed events', async () => {
  assert.equal((await app.onIssueUpdated(undefined)).skipped, 'no issue key');
  assert.equal((await app.onIssueUpdated({ issue: { key: 'OTHER-1' }, changelog: { items: [{ field: 'summary' }] } })).skipped, 'not in a safety thread');
});
