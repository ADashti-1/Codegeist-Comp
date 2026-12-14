'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { SAFETY_RULE_REGISTRY, REGISTRY_VERSION, SOURCE_STATUS, mergeOrgPolicy } = require('../src/domain/safetyRegistry');
const { evaluateAsilJustification, evaluateAsilDecomposition, detectAsilConflicts } = require('../src/domain/asilAssurance');
const { INDEPENDENCE_OUTCOME, assessReviewerIndependence } = require('../src/domain/independenceAssurance');
const { ASSURANCE_OUTCOME, assessReleaseAssurance } = require('../src/domain/releaseAssurance');
const { buildGraph, findGaps, assessReadiness, LEVELS } = require('../src/domain/model');
const { evaluateEvidenceFreshness, VERIFICATION_STATES } = require('../src/domain/evidenceFreshness');
const { buildStarterGsn } = require('../src/domain/gsn');

function issue(key, summary, labels = [], links = [], statusCategory = 'new', desc = '') {
  return {
    key,
    fields: {
      summary,
      labels,
      status: { name: statusCategory === 'done' ? 'Done' : 'To Do', statusCategory: { key: statusCategory } },
      issuetype: { name: 'Task' },
      description: desc,
      issuelinks: links.map((targetKey) => ({ type: { name: 'Relates' }, outwardIssue: { key: targetKey } })),
    },
  };
}

test('safety rule registry has version, sourceStatus, rationale, and limitations for every rule', () => {
  assert.ok(REGISTRY_VERSION);
  assert.ok(SAFETY_RULE_REGISTRY.length >= 12);
  for (const r of SAFETY_RULE_REGISTRY) {
    assert.ok(r.ruleId);
    assert.ok(Object.values(SOURCE_STATUS).includes(r.sourceStatus));
    assert.ok(r.rationale);
    assert.ok(r.limitations);
  }
  const policy = mergeOrgPolicy({ policyVersion: 2, blockReleaseOnStaleEvidence: false });
  assert.equal(policy.policyVersion, 2);
  assert.equal(policy.blockReleaseOnStaleEvidence, false);
});

test('AUDIT-002 regression: two siblings with asil-decomposed and NO FFI/DFA evidence fail with INCOMPLETE_EVIDENCE', () => {
  const g = buildGraph([
    issue('AEB-1', 'SG', ['fusa-safety-goal', 'asil-d'], ['AEB-2']),
    issue('AEB-2', 'FSR', ['fusa-fsr', 'asil-d'], ['AEB-3', 'AEB-4']),
    issue('AEB-3', 'TSR A', ['fusa-tsr', 'asil-b', 'asil-decomposed']),
    issue('AEB-4', 'TSR B', ['fusa-tsr', 'asil-b']),
  ]);
  const gaps = findGaps(g);
  const asil002 = gaps.find((x) => x.ruleId === 'ASIL-002' && x.key === 'AEB-3');
  assert.ok(asil002, 'Expected ASIL-002 when architectural FFI/DFA evidence is missing');
  assert.equal(asil002.decompositionStatus, 'INCOMPLETE_EVIDENCE');
  assert.match(asil002.message, /Decomposition evidence incomplete/);
});

test('valid ASIL decomposition pattern WITH FFI/DFA evidence passes ASIL-002', () => {
  const g = buildGraph([
    issue('AEB-1', 'SG', ['fusa-safety-goal', 'asil-d'], ['AEB-2']),
    issue('AEB-2', 'FSR', ['fusa-fsr', 'asil-d'], ['AEB-3', 'AEB-4']),
    issue('AEB-3', 'TSR A', ['fusa-tsr', 'asil-b', 'asil-decomposed', 'ffi-analyzed']),
    issue('AEB-4', 'TSR B', ['fusa-tsr', 'asil-b', 'dfa-completed']),
  ]);
  const decomp = evaluateAsilDecomposition(g.nodes.get('AEB-3'), g);
  assert.equal(decomp.valid, true);
  assert.equal(decomp.status, 'EVIDENCE_PRESENT_REQUIRES_SIGN_OFF');
});

test('invalid ASIL decomposition pattern (D -> A + A) is rejected', () => {
  const g = buildGraph([
    issue('AEB-1', 'SG', ['fusa-safety-goal', 'asil-d'], ['AEB-2']),
    issue('AEB-2', 'FSR', ['fusa-fsr', 'asil-d'], ['AEB-3', 'AEB-4']),
    issue('AEB-3', 'TSR A', ['fusa-tsr', 'asil-a', 'asil-decomposed', 'ffi-analyzed']),
    issue('AEB-4', 'TSR B', ['fusa-tsr', 'asil-a']),
  ]);
  const decomp = evaluateAsilDecomposition(g.nodes.get('AEB-3'), g);
  assert.equal(decomp.valid, false);
  assert.equal(decomp.status, 'INVALID_PATTERN');
});

test('ASIL justification & conflict detection flag label-only ASIL and conflicting parents', () => {
  const g = buildGraph([
    issue('AEB-1', 'SG D', ['fusa-safety-goal', 'asil-d'], ['AEB-3']),
    issue('AEB-2', 'SG B', ['fusa-safety-goal', 'asil-b'], ['AEB-3']),
    issue('AEB-3', 'FSR', ['fusa-fsr']),
  ]);
  const just = evaluateAsilJustification(g.nodes.get('AEB-1'));
  assert.equal(just.status, 'LABEL_ONLY_REQUIRES_HARA_CONFIRMATION');
  const conflict = detectAsilConflicts(g.nodes.get('AEB-3'), g);
  assert.equal(conflict.hasConflict, true);
});

test('superseded item active in safety thread triggers TRACE-001', () => {
  const g = buildGraph([
    issue('AEB-1', 'SG', ['fusa-safety-goal', 'asil-d'], ['AEB-2']),
    issue('AEB-2', 'Old FSR', ['fusa-fsr', 'fusa-superseded']),
  ]);
  const gaps = findGaps(g);
  assert.ok(gaps.some((x) => x.ruleId === 'TRACE-001' && x.key === 'AEB-2'));
});

test('verification Done without execution/version evidence is marked EVIDENCE_INCOMPLETE', () => {
  const g = buildGraph([
    issue('AEB-1', 'TSR', ['fusa-tsr', 'asil-d'], ['AEB-2']),
    issue('AEB-2', 'Test', ['fusa-test'], [], 'done'),
  ]);
  const freshness = evaluateEvidenceFreshness(g, [], {}, {});
  assert.equal(freshness.items[0].verificationState, VERIFICATION_STATES.EVIDENCE_INCOMPLETE);
});

test('reviewer independence 5-state model handles self-review, co-modifier, missing TWG, and cross-team', () => {
  const selfRes = assessReviewerIndependence({ authorAccountId: 'u1', reviewerAccountId: 'u1', highestAsil: 'D' });
  assert.equal(selfRes.outcome, INDEPENDENCE_OUTCOME.INELIGIBLE);

  const modRes = assessReviewerIndependence({ authorAccountId: 'u1', reviewerAccountId: 'u2', modifierAccountIds: ['u2'], highestAsil: 'C' });
  assert.equal(modRes.outcome, INDEPENDENCE_OUTCOME.INELIGIBLE);

  const missingTwg = assessReviewerIndependence({ authorAccountId: 'u1', reviewerAccountId: 'u2', highestAsil: 'D' });
  assert.equal(missingTwg.outcome, INDEPENDENCE_OUTCOME.INSUFFICIENT_ORGANISATIONAL_INFO);

  const diffTeam = assessReviewerIndependence({
    authorAccountId: 'u1',
    reviewerAccountId: 'u2',
    highestAsil: 'D',
    authorTeams: { available: true, teams: [{ id: 't1', name: 'A' }] },
    reviewerTeams: { available: true, teams: [{ id: 't2', name: 'B' }] },
  });
  assert.equal(diffTeam.outcome, INDEPENDENCE_OUTCOME.HUMAN_CONFIRMATION_REQUIRED);
});

test('release assurance never overrides mandatory blockers even with high numerical score', () => {
  const g = buildGraph([
    issue('AEB-1', 'Hazard', ['fusa-hazard']),
  ]);
  const readiness = assessReadiness(g);
  const assurance = assessReleaseAssurance({
    graph: g,
    readiness: { ...readiness, score: 98 },
  });
  assert.equal(assurance.outcome, ASSURANCE_OUTCOME.BLOCKED);
  assert.match(assurance.disclaimer, /does not constitute formal ISO 26262/);
});

test('AUDIT-001 regression: buildStarterGsn only attaches actual descendant tests to each Safety Goal', () => {
  const g = buildGraph([
    issue('SG-1', 'Goal 1', ['fusa-safety-goal', 'asil-d'], ['FSR-1']),
    issue('SG-2', 'Goal 2', ['fusa-safety-goal', 'asil-b'], []),
    issue('FSR-1', 'FSR 1', ['fusa-fsr'], ['T-1']),
    issue('T-1', 'Test 1', ['fusa-test'], [], 'done'),
  ]);
  const gsn = buildStarterGsn(g, 'AEB');
  const sg2Edges = gsn.edges.filter((e) => e.source === 'G-SG-2');
  assert.equal(sg2Edges.length, 0, 'SG-2 has no descendant tests and must not receive T-1');
});
