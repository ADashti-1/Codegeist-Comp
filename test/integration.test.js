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
