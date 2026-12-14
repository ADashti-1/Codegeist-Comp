'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildGraph, findGaps } = require('../src/domain/model');
const { investigateFinding, reassessEngineerProposal } = require('../src/domain/investigator');

const issues = [
  {
    key: 'AEB-1',
    fields: {
      summary: 'Unintended braking hazard',
      status: { name: 'Done', statusCategory: { key: 'done' } },
      labels: ['fusa-hazard', 'asil-d'],
      issuelinks: [{ outwardIssue: { key: 'AEB-2' }, type: { name: 'Relates' } }],
    },
  },
  {
    key: 'AEB-2',
    fields: {
      summary: 'Prevent unintended braking',
      status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
      labels: ['fusa-safety-goal', 'asil-d'],
      issuelinks: [{ outwardIssue: { key: 'AEB-3' }, type: { name: 'Relates' } }],
    },
  },
  {
    key: 'AEB-3',
    fields: {
      summary: 'FSR: Brake torque limiter',
      status: { name: 'To Do', statusCategory: { key: 'new' } },
      labels: ['fusa-fsr'],
      issuelinks: [],
    },
  },
];

test('investigateFinding returns all 12 sections with real Jira references and multiple resolution options', () => {
  const graph = buildGraph(issues);
  const gaps = findGaps(graph);
  const verGap = gaps.find((g) => g.key === 'AEB-3' && g.ruleId === 'VER-001');
  assert.ok(verGap, 'Expected VER-001 gap on AEB-3');

  const inv = investigateFinding({ finding: verGap, graph, allFindings: gaps });
  assert.ok(inv.problemSummary.includes('AEB-3'));
  assert.ok(inv.rootCause.facts.length > 0);
  assert.ok(inv.supportingIssues.some((s) => s.key === 'AEB-3'));
  assert.ok(inv.affectedSafetyGoals.some((g) => g.key === 'AEB-2'));
  assert.ok(inv.evidenceGaps.length > 0);
  assert.equal(inv.severityAndUrgency.asil, 'D');
  assert.ok(inv.resolutionOptions.length >= 2);
  assert.ok(inv.resolutionOptions.some((o) => o.isPreferred));
  assert.ok(inv.requiredHumanDecisions.length > 0);
});

test('reassessEngineerProposal evaluates alternative without auto-approving', () => {
  const graph = buildGraph(issues);
  const gaps = findGaps(graph);
  const verGap = gaps.find((g) => g.key === 'AEB-3' && g.ruleId === 'VER-001');
  const inv = investigateFinding({ finding: verGap, graph, allFindings: gaps });

  const reassessment = reassessEngineerProposal({
    investigation: inv,
    finding: verGap,
    actionType: 'PROPOSE_WORKAROUND',
    proposalText: 'Use existing HIL rig test AEB-99 as temporary coverage while dedicated test is built.',
    additionalEvidence: 'HIL-RUN-42',
    graph,
  });

  assert.equal(reassessment.autoApproved, false);
  assert.ok(reassessment.requirementChecks.length > 0);
  assert.ok(reassessment.consequences.length > 0);
  assert.ok(reassessment.suggestedAdditionalVerification.length > 0);
});
