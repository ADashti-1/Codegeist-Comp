'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('../src/domain/model');
const { demoAsIssues, DEMO_ITEMS } = require('../src/domain/demo-data');

const keyFor = (ref) => `AEB-${DEMO_ITEMS.findIndex((d) => d.ref === ref) + 1}`;
const graph = () => m.buildGraph(demoAsIssues('AEB'));

test('labels classify level and ASIL', () => {
  assert.equal(m.levelFromLabels(['FUSA-HAZARD']), m.LEVELS.HAZARD);
  assert.equal(m.levelFromLabels(['fusa-test', 'fusa-fsr']), m.LEVELS.FSR);
  assert.equal(m.levelFromLabels(['frontend']), null);
  assert.equal(m.asilFromLabels(['asil-b', 'asil-d']), 'D');
  assert.equal(m.asilFromLabels(['asil-qm']), 'QM');
  assert.equal(m.asilFromLabels(['asil-e']), null);
});

test('graph includes linked unlabelled implementation items, excludes unrelated ones', () => {
  const issues = demoAsIssues('AEB');
  issues.push({ key: 'AEB-99', fields: { summary: 'Unrelated', labels: [], status: { name: 'To Do', statusCategory: { key: 'new' } }, issuelinks: [] } });
  const g = m.buildGraph(issues);
  assert.equal(g.nodes.size, DEMO_ITEMS.length);
  assert.equal(g.nodes.get(keyFor('IMPL-2')).level, m.LEVELS.IMPLEMENTATION);
  assert.ok(!g.nodes.has('AEB-99'));
});

test('ASIL inherits downwards from safety goals', () => {
  const g = graph();
  assert.equal(g.nodes.get(keyFor('FSR-1')).asil, 'D');
  assert.equal(g.nodes.get(keyFor('FSR-1')).asilSource, 'inherited');
  assert.equal(g.nodes.get(keyFor('IMPL-2')).asil, 'D');
  assert.equal(g.nodes.get(keyFor('IMPL-3')).asil, 'B');
});

test('every seeded defect is detected', () => {
  const gaps = m.findGaps(graph());
  const has = (rule, ref) => gaps.some((g) => g.ruleId === rule && g.key === keyFor(ref));
  assert.ok(has('HAZ-001', 'HAZ-3'), 'hazard without goal');
  assert.ok(has('ASIL-001', 'FSR-4'), 'ASIL downgrade');
  assert.ok(has('FSR-001', 'FSR-4'), 'FSR not refined');
  assert.ok(has('VER-001', 'FSR-4'), 'FSR without test');
  assert.ok(has('VER-002', 'TSR-2'), 'failed test on TSR');
  assert.ok(has('VER-002', 'FSR-2'), 'failed test propagates to FSR');
  assert.ok(has('IMPL-001', 'IMPL-4'), 'orphan implementation');
  // Healthy chains must not be flagged.
  for (const ref of ['SG-1', 'FSR-1', 'TSR-1', 'IMPL-1', 'FSR-3', 'TSR-3', 'IMPL-3', 'HAZ-1', 'HAZ-2']) {
    assert.ok(!gaps.some((g) => g.key === keyFor(ref)), `${ref} should be clean`);
  }
  assert.equal(gaps[0].severity, 'blocker', 'blockers sorted first');
});

test('decomposition label suppresses ASIL downgrade finding', () => {
  const issues = demoAsIssues('AEB');
  const fsr4 = issues.find((i) => i.key === keyFor('FSR-4'));
  fsr4.fields.labels.push('asil-decomposed');
  const gaps = m.findGaps(m.buildGraph(issues));
  assert.ok(!gaps.some((g) => g.ruleId === 'ASIL-001'));
});

test('change impact for the brake ramp limiter is ASIL D with failed re-verification', () => {
  const r = m.analyzeImpact(graph(), keyFor('IMPL-2'));
  assert.equal(r.inSafetyScope, true);
  assert.equal(r.highestAsil, 'D');
  assert.equal(r.riskLevel, 'HIGH');
  assert.deepEqual(r.safetyGoals.map((x) => x.key), [keyFor('SG-1')]);
  assert.deepEqual(r.hazards.map((x) => x.key), [keyFor('HAZ-1')]);
  const t2 = r.reverification.find((t) => t.key === keyFor('TEST-2'));
  assert.equal(t2.result, 'FAILED');
  assert.equal(r.review.reviewers, 2);
  assert.ok(r.blastRadius >= 5);
});

test('impact on an item outside scope is reported, not thrown', () => {
  const r = m.analyzeImpact(graph(), 'NOPE-1');
  assert.equal(r.inSafetyScope, false);
});

test('readiness is NOT_READY with blockers and computes coverage', () => {
  const r = m.assessReadiness(graph());
  assert.equal(r.verdict, 'NOT_READY');
  assert.ok(r.blockers >= 3);
  assert.ok(r.score > 0 && r.score < 100);
  assert.equal(r.tests.total, 3);
  assert.equal(r.tests.failed, 1);
  assert.equal(r.tests.passed, 2);
  assert.equal(r.requirementCount, 7);
});

test('fully traced chain is READY with score 100', () => {
  const mk = (key, labels, links, cat = 'done') => ({ key, fields: { summary: key, labels, status: { name: 'Done', statusCategory: { key: cat } }, issuelinks: links.map((k) => ({ type: { name: 'Relates' }, outwardIssue: { key: k } })) } });
  const g = m.buildGraph([
    mk('X-1', ['fusa-hazard'], ['X-2']),
    mk('X-2', ['fusa-safety-goal', 'asil-c'], ['X-1', 'X-3']),
    mk('X-3', ['fusa-fsr'], ['X-2', 'X-4', 'X-6']),
    mk('X-4', ['fusa-tsr'], ['X-3', 'X-5', 'X-6']),
    mk('X-5', [], ['X-4']),
    mk('X-6', ['fusa-test'], ['X-3', 'X-4']),
  ]);
  const r = m.assessReadiness(g);
  assert.equal(r.verdict, 'READY');
  assert.equal(r.score, 100);
  assert.equal(r.verificationCoverage, 100);
});

test('empty input gives NO_DATA', () => {
  const r = m.assessReadiness(m.buildGraph([]));
  assert.equal(r.verdict, 'NO_DATA');
  assert.equal(r.score, 0);
});

test('trace matrix and thread views', () => {
  const g = graph();
  const rows = m.traceMatrix(g);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].asil, 'D');
  const t = m.threadFor(g, keyFor('TSR-2'));
  assert.equal(t.byLevel['Safety Goal'][0].key, keyFor('SG-1'));
  assert.ok(t.byLevel['Technical Safety Req'][0].isSelf);
  assert.equal(m.threadFor(g, 'NOPE-1'), null);
});

test('cycles in links do not hang traversal', () => {
  const mk = (key, labels, links) => ({ key, fields: { summary: key, labels, status: { name: 'To Do', statusCategory: { key: 'new' } }, issuelinks: links.map((k) => ({ type: { name: 'Relates' }, outwardIssue: { key: k } })) } });
  const g = m.buildGraph([mk('C-1', ['fusa-fsr'], ['C-2']), mk('C-2', ['fusa-fsr'], ['C-1'])]);
  assert.equal(m.descendants(g, 'C-1').length, 0);
  assert.ok(m.findGaps(g).length > 0);
});

test('ASIL-002 flags incomplete decomposition without a redundant sibling', () => {
  const mk = (key, labels, links) => ({
    key,
    fields: { summary: key, labels, status: { name: 'Done', statusCategory: { key: 'done' } }, issuelinks: links.map((k) => ({ type: { name: 'Relates' }, outwardIssue: { key: k } })) },
  });
  const g1 = m.buildGraph([
    mk('D-1', ['fusa-safety-goal', 'asil-d'], ['D-2']),
    mk('D-2', ['fusa-fsr', 'asil-b', 'asil-decomposed'], ['D-1']),
  ]);
  const gaps1 = m.findGaps(g1);
  assert.ok(gaps1.some((g) => g.ruleId === 'ASIL-002' && g.key === 'D-2'));

  const g2 = m.buildGraph([
    mk('D-1', ['fusa-safety-goal', 'asil-d'], ['D-2', 'D-3']),
    mk('D-2', ['fusa-fsr', 'asil-b', 'asil-decomposed', 'ffi-analyzed'], ['D-1']),
    mk('D-3', ['fusa-fsr', 'asil-b', 'asil-decomposed', 'dfa-completed'], ['D-1']),
  ]);
  const gaps2 = m.findGaps(g2);
  assert.ok(!gaps2.some((g) => g.ruleId === 'ASIL-002'));
});

test('findStaleItems detects thread changes after sign-off timestamp', () => {
  const mk = (key, labels, links, updated) => ({
    key,
    fields: { summary: key, labels, updated, status: { name: 'Done', statusCategory: { key: 'done' } }, issuelinks: links.map((k) => ({ type: { name: 'Relates' }, outwardIssue: { key: k } })) },
  });
  const g = m.buildGraph([
    mk('S-1', ['fusa-safety-goal', 'asil-d'], ['S-2'], '2026-01-01T10:00:00.000Z'),
    mk('S-2', ['fusa-impl'], ['S-1'], '2026-01-05T12:00:00.000Z'),
  ]);
  assert.equal(m.findStaleItems(g, 'S-2', '2026-01-06T00:00:00.000Z').length, 0);
  const stale = m.findStaleItems(g, 'S-2', '2026-01-02T00:00:00.000Z');
  assert.deepEqual(stale.map((x) => x.key), ['S-2']);
});
