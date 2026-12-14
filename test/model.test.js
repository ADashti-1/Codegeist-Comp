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

/* ------------------------------ suspect links ----------------------------- */

const withLabel = (issues, key, label) => issues.map((i) => (i.key === key ? { ...i, fields: { ...i.fields, labels: [...i.fields.labels, label] } } : i));

test('material changes: requirement text and ASIL/role labels count, housekeeping does not', () => {
  assert.deepEqual(m.materialChanges([{ field: 'summary', fromString: 'a', toString: 'b' }]), ['summary']);
  assert.deepEqual(m.materialChanges([{ fieldId: 'description' }]), ['description']);
  assert.deepEqual(m.materialChanges([{ field: 'labels', fromString: 'fusa-fsr', toString: 'asil-d fusa-fsr' }]), ['labels (asil-d)']);
  assert.deepEqual(m.materialChanges([{ field: 'labels', fromString: 'fusa-test', toString: 'fusa-suspect fusa-test' }]), []);
  assert.deepEqual(m.materialChanges([{ field: 'labels', from: null, to: 'fusa-impact-assessed' }]), []);
  assert.deepEqual(m.materialChanges([{ field: 'status' }, { field: 'Link' }, { field: 'assignee' }]), []);
  assert.deepEqual(m.materialChanges(undefined), []);
});

test('changing a requirement makes its passed tests suspect, not failed or unrun ones', () => {
  const g = graph();
  const targets = m.suspectTargets(g, keyFor('FSR-1')).map((t) => t.key);
  assert.deepEqual(targets, [keyFor('TEST-1')]);
  // TSR-2's only test already failed: nothing to invalidate.
  assert.deepEqual(m.suspectTargets(g, keyFor('TSR-2')), []);
  // Changing a test never makes other tests suspect.
  assert.deepEqual(m.suspectTargets(g, keyFor('TEST-1')), []);
  // Unknown key is a no-op.
  assert.deepEqual(m.suspectTargets(g, 'AEB-999'), []);
});

test('a suspect test is not evidence: VER-004 fires and readiness drops', () => {
  const before = m.assessReadiness(graph());
  const issues = withLabel(demoAsIssues('AEB'), keyFor('TEST-1'), 'fusa-suspect');
  const g = m.buildGraph(issues);
  const after = m.assessReadiness(g);
  const v4 = after.gaps.filter((x) => x.ruleId === 'VER-004');
  assert.ok(v4.some((x) => x.key === keyFor('TSR-1') && x.severity === 'blocker'));
  assert.ok(v4[0].ref.startsWith('ISO 26262-8'));
  assert.equal(after.tests.suspect, 1);
  assert.equal(after.tests.passed, before.tests.passed - 1);
  assert.ok(after.score < before.score);
  const impact = m.analyzeImpact(g, keyFor('IMPL-1'));
  assert.equal(impact.reverification.find((t) => t.key === keyFor('TEST-1')).result, 'SUSPECT');
  assert.ok(m.suspectTargets(g, keyFor('FSR-1')).length === 0, 'already suspect tests are not flagged twice');
});

test('every finding carries an ISO 26262:2018 part and clause reference', () => {
  for (const gap of m.assessReadiness(graph()).gaps) assert.match(gap.ref, /^ISO 26262-\d:2018, (\d+\.\d+\.\d+|clause \d+)/);
  for (const ref of Object.values(m.RULE_REFS)) assert.match(ref, /^ISO 26262-[2-9]:2018, /);
});

/* --------------------------- ASIL decomposition --------------------------- */

const mkDone = (key, labels, links) => ({ key, fields: { summary: key, labels, status: { name: 'Done', statusCategory: { key: 'done' } }, issuelinks: links.map((k) => ({ type: { name: 'Relates' }, outwardIssue: { key: k } })) } });
/** A goal of ASIL `goal` with two FSRs under it, each { asil, decomposed }. */
const decompositionCase = (goal, a, b) =>
  m.buildGraph([
    mkDone('D-1', ['fusa-safety-goal', `asil-${goal.toLowerCase()}`], ['D-2', 'D-3']),
    mkDone('D-2', ['fusa-fsr', `asil-${a.asil.toLowerCase()}`, ...(a.decomposed ? ['asil-decomposed'] : [])], ['D-1']),
    mkDone('D-3', ['fusa-fsr', `asil-${b.asil.toLowerCase()}`, ...(b.decomposed ? ['asil-decomposed'] : [])], ['D-1']),
  ]);
const asilRules = (g) => m.findGaps(g).filter((x) => x.ruleId.startsWith('ASIL-')).map((x) => `${x.ruleId} ${x.key}`);

test('ASIL decomposition: valid ISO 26262-9 schemes raise no ASIL finding and read as A(B)', () => {
  const b = decompositionCase('B', { asil: 'A', decomposed: true }, { asil: 'A', decomposed: true });
  assert.deepEqual(asilRules(b), []);
  assert.equal(m.analyzeImpact(b, 'D-2').decomposedFrom, 'B');
  assert.deepEqual(asilRules(decompositionCase('D', { asil: 'C', decomposed: true }, { asil: 'A', decomposed: true })), []);
  assert.deepEqual(asilRules(decompositionCase('D', { asil: 'B', decomposed: true }, { asil: 'B', decomposed: true })), []);
  assert.deepEqual(asilRules(decompositionCase('C', { asil: 'C', decomposed: true }, { asil: 'QM', decomposed: true })), []);
  assert.match(m.DECOMPOSITION_SCHEMES.D, /C\(D\) \+ A\(D\)/);
});

test('ASIL decomposition: missing or too weak partner is ASIL-002; undeclared downgrade stays ASIL-001', () => {
  // A(B) alone: the partner is not declared as decomposed.
  const lone = decompositionCase('B', { asil: 'A', decomposed: true }, { asil: 'B', decomposed: false });
  const g2 = m.findGaps(lone).find((x) => x.ruleId === 'ASIL-002');
  assert.equal(g2.key, 'D-2');
  assert.equal(g2.severity, 'blocker');
  assert.match(g2.fix, /ASIL A\(B\)/);
  assert.match(g2.ref, /ISO 26262-9:2018, clause 5/);
  // D decomposed into B(D) + A(D): ranks 2 + 1 do not reach D (4).
  const weak = decompositionCase('D', { asil: 'B', decomposed: true }, { asil: 'A', decomposed: true });
  assert.deepEqual(asilRules(weak).sort(), ['ASIL-002 D-2', 'ASIL-002 D-3']);
  // No declaration at all is the original downgrade blocker.
  const silent = decompositionCase('C', { asil: 'A', decomposed: false }, { asil: 'C', decomposed: false });
  assert.deepEqual(asilRules(silent), ['ASIL-001 D-2']);
});

/* ------------------------ explainable health score ------------------------ */

test('the health score is fully explained by its breakdown; the verdict follows blockers only', () => {
  const r = m.assessReadiness(graph());
  const b = r.scoreBreakdown;
  assert.equal(b.possible, b.rows.reduce((s, x) => s + x.possible, 0));
  assert.equal(b.earned, b.rows.reduce((s, x) => s + x.earned, 0));
  for (const row of b.rows) assert.equal(row.items, row.clean + row.majorOnly + row.blocked);
  assert.equal(b.weightedCoverage, Math.round((b.earned / b.possible) * 100));
  assert.equal(b.blockerPenalty, Math.min(30, r.blockers * 3));
  assert.equal(r.score, Math.max(0, Math.round((b.earned / b.possible) * 100 - b.blockerPenalty)));
  // Hazards and the untraced hotfix carry no ASIL of their own: they are weighted as QM.
  assert.deepEqual(b.rows.map((x) => x.asil), ['D', 'B', 'A', 'QM']);
  assert.equal(r.verdict, 'NOT_READY');
  assert.match(r.verdictReason, /blocking finding.*whatever the health score/);

  // A high score cannot hide a blocker: one ASIL downgrade among many clean items is still NOT_READY.
  const many = [mkDone('H-1', ['fusa-safety-goal', 'asil-a'], [])];
  for (let i = 2; i <= 30; i += 1) many.push(mkDone(`H-${i}`, ['fusa-hazard'], ['H-1']));
  many[0].fields.issuelinks = many.slice(1).map((x) => ({ type: { name: 'Relates' }, outwardIssue: { key: x.key } }));
  const g = m.buildGraph([...many, mkDone('H-99', ['fusa-fsr', 'asil-qm'], ['H-1'])]);
  const hi = m.assessReadiness(g);
  assert.ok(hi.blockers >= 1);
  assert.equal(hi.verdict, 'NOT_READY');
});

/* --------------------------- thread fingerprint --------------------------- */

test('thread fingerprint changes with the item or anything upstream, not with status or tests', () => {
  const issues = demoAsIssues('AEB');
  const fp = (list) => m.threadFingerprint(m.buildGraph(list), keyFor('IMPL-2'));
  const base = fp(issues);
  assert.ok(base.includes(keyFor('SG-1')));
  const edit = (ref, f) => issues.map((i) => (i.key === keyFor(ref) ? { ...i, fields: f({ ...i.fields }) } : i));
  assert.notEqual(fp(edit('FSR-2', (x) => ({ ...x, summary: `${x.summary} (changed)` }))), base);
  assert.equal(fp(edit('FSR-1', (x) => ({ ...x, summary: `${x.summary} (changed)` }))), base, 'a different branch does not matter');
  assert.notEqual(fp(edit('IMPL-2', (x) => ({ ...x, labels: [...x.labels, 'asil-b'] }))), base);
  assert.equal(fp(edit('IMPL-2', (x) => ({ ...x, status: { name: 'Done', statusCategory: { key: 'done' } } }))), base);
  assert.equal(fp(edit('TEST-2', (x) => ({ ...x, labels: x.labels.filter((l) => l !== 'test-failed') }))), base);
  assert.equal(m.threadFingerprint(m.buildGraph(issues), 'AEB-999'), null);
});

/* ------------------------------ rule catalogue ----------------------------- */

const { RULE_CATALOGUE } = require('../src/domain/rule-catalogue');

/** Issue fixture: done unless `open`; links are outward to `links`. */
const mkItem = (key, labels, links = [], open = false) => ({
  key,
  fields: {
    summary: key,
    labels,
    status: open ? { name: 'To Do', statusCategory: { key: 'new' } } : { name: 'Done', statusCategory: { key: 'done' } },
    issuelinks: links.map((k) => ({ type: { name: 'Relates' }, outwardIssue: { key: k } })),
  },
});

/** One graph that breaks every rule, at ASIL D and at ASIL A where severity depends on ASIL. */
const everyRuleBroken = () =>
  m.buildGraph([
    mkItem('H-1', ['fusa-hazard']),
    mkItem('G-0', ['fusa-safety-goal']),
    mkItem('I-0', ['fusa-impl']),
    mkItem('HD', ['fusa-hazard'], ['GD']),
    mkItem('GD', ['fusa-safety-goal', 'asil-d'], ['FD1', 'FD2', 'FD3', 'FD4', 'FD5', 'FD6', 'FD7']),
    mkItem('FD1', ['fusa-fsr']),
    mkItem('FD2', ['fusa-fsr'], ['TD2']),
    mkItem('TD2', ['fusa-tsr']),
    mkItem('FD3', ['fusa-fsr'], ['ID3']),
    mkItem('ID3', ['fusa-impl'], ['XD3']),
    mkItem('XD3', ['fusa-test', 'test-failed']),
    mkItem('FD4', ['fusa-fsr'], ['ID4']),
    mkItem('ID4', ['fusa-impl'], ['XD4']),
    mkItem('XD4', ['fusa-test', 'fusa-suspect']),
    mkItem('FD5', ['fusa-fsr'], ['ID5']),
    mkItem('ID5', ['fusa-impl'], ['XD5'], true),
    mkItem('XD5', ['fusa-test'], [], true),
    mkItem('FD6', ['fusa-fsr', 'asil-b']),
    mkItem('FD7', ['fusa-fsr', 'asil-b', 'asil-decomposed'], ['ID7']),
    mkItem('ID7', ['fusa-impl'], ['XD7']),
    mkItem('XD7', ['fusa-test']),
    mkItem('GA', ['fusa-safety-goal', 'asil-a'], ['FA1', 'FA2', 'FA4']),
    mkItem('FA1', ['fusa-fsr']),
    mkItem('FA2', ['fusa-fsr'], ['TA2']),
    mkItem('TA2', ['fusa-tsr']),
    mkItem('FA4', ['fusa-fsr'], ['IA4']),
    mkItem('IA4', ['fusa-impl'], ['XA4']),
    mkItem('XA4', ['fusa-test', 'fusa-suspect']),
  ]);

test('rule catalogue lists exactly the rules the engine has, each with its ISO 26262 reference', () => {
  assert.deepEqual(RULE_CATALOGUE.map((r) => r.id).sort(), Object.keys(m.RULE_REFS).sort());
  for (const r of RULE_CATALOGUE) {
    assert.equal(r.ref, m.RULE_REFS[r.id]);
    assert.ok(['blocker', 'major', 'asil'].includes(r.severity), r.id);
    assert.ok(r.checks.length > 20 && r.scope, r.id);
  }
});

test('rule catalogue severities match what the engine reports, and every rule can fire', () => {
  const bySeverity = new Map(RULE_CATALOGUE.map((r) => [r.id, r.severity]));
  const gaps = [...m.findGaps(everyRuleBroken()), ...m.findGaps(graph())];
  const fired = new Set();
  for (const g of gaps) {
    const expected = bySeverity.get(g.ruleId);
    assert.ok(expected, `${g.ruleId} is missing from the catalogue`);
    const want = expected === 'asil' ? (g.asil === 'C' || g.asil === 'D' ? 'blocker' : 'major') : expected;
    assert.equal(g.severity, want, `${g.ruleId} on ${g.key} (ASIL ${g.asil})`);
    fired.add(`${g.ruleId}|${g.severity}`);
  }
  for (const r of RULE_CATALOGUE) {
    const levels = r.severity === 'asil' ? ['blocker', 'major'] : [r.severity];
    for (const s of levels) assert.ok(fired.has(`${r.id}|${s}`), `${r.id} never fired as ${s}`);
  }
});