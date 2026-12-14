'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildCapabilityProfiles } = require('../src/domain/intelligence/capabilityGraph');
const { evaluateEligibility } = require('../src/domain/intelligence/eligibility');
const { DEFAULT_WEIGHTS, normaliseWeights, scoreCandidate, rankCandidates } = require('../src/domain/intelligence/suitabilityScoring');
const { analyzeWorkload } = require('../src/domain/intelligence/workloadAnalysis');
const { allocateTeamWorkflow } = require('../src/domain/intelligence/allocationEngine');
const { compareAllocationScenarios } = require('../src/domain/intelligence/scenarioAnalysis');
const { recordAllocationDecision, evaluateOutcomeFeedback, proposeWeightAdjustment } = require('../src/domain/intelligence/outcomeFeedback');
const { buildEngineeringIntelligence } = require('../src/domain/intelligence/engineeringInvestigator');

const NOW = Date.parse('2026-12-14T12:00:00Z');

function makeIssue({
  key,
  summary,
  accountId,
  displayName,
  statusCategory = 'done',
  labels = [],
  components = [],
  issueType = 'Task',
  timeestimate = 0,
  timeoriginalestimate = 0,
  timespent = 0,
  duedate = null,
  updated = '2026-12-10T10:00:00Z',
  priority = 'Medium',
  issuelinks = [],
}) {
  return {
    key,
    fields: {
      summary,
      status: { statusCategory: { key: statusCategory } },
      assignee: accountId ? { accountId, displayName: displayName || accountId } : null,
      labels,
      components: components.map((name) => ({ name })),
      issuetype: { name: issueType },
      timeestimate,
      timeoriginalestimate,
      timespent,
      duedate,
      updated,
      priority: { name: priority },
      issuelinks,
    },
  };
}

const USERS = [
  { accountId: 'u-alice', displayName: 'Alice (Safety Expert)', active: true },
  { accountId: 'u-bob', displayName: 'Bob (Available Dev)', active: true },
  { accountId: 'u-carol', displayName: 'Carol (Reviewer)', active: true },
  { accountId: 'u-inactive', displayName: 'Inactive User', active: false },
];

const TEAMS = {
  'u-alice': { available: true, teams: [{ id: 'team-aeb', name: 'AEB Control' }] },
  'u-bob': { available: true, teams: [{ id: 'team-aeb', name: 'AEB Control' }] },
  'u-carol': { available: true, teams: [{ id: 'team-safety', name: 'Independent Safety' }] },
};

const ISSUES = [
  makeIssue({
    key: 'AEB-1',
    summary: 'AEB braking controller watchdog',
    accountId: 'u-alice',
    statusCategory: 'done',
    labels: ['fusa-tsr', 'asil-d'],
    components: ['Braking'],
    timeoriginalestimate: 3600 * 8,
    timespent: 3600 * 8,
    duedate: '2026-12-12',
  }),
  makeIssue({
    key: 'AEB-2',
    summary: 'AEB radar fusion verification',
    accountId: 'u-alice',
    statusCategory: 'done',
    labels: ['fusa-test', 'asil-d'],
    components: ['Braking'],
    timeoriginalestimate: 3600 * 4,
    timespent: 3600 * 4,
    duedate: '2026-12-12',
  }),
  // Alice has heavy active workload (28h remaining + overdue)
  makeIssue({
    key: 'AEB-3',
    summary: 'Active ECU task',
    accountId: 'u-alice',
    statusCategory: 'indeterminate',
    timeestimate: 3600 * 28,
    duedate: '2026-12-01',
    priority: 'High',
  }),
  // Bob has 1 completed QM task, 0h active workload
  makeIssue({
    key: 'AEB-4',
    summary: 'General logging cleanup',
    accountId: 'u-bob',
    statusCategory: 'done',
    labels: ['fusa-impl', 'asil-a'],
  }),
  // Carol has ASIL D verification experience and low workload
  makeIssue({
    key: 'AEB-5',
    summary: 'Independent HIL verification',
    accountId: 'u-carol',
    statusCategory: 'done',
    labels: ['fusa-test', 'asil-d'],
    components: ['Verification'],
  }),
];

test('normaliseWeights preserves ratios and sums to 100', () => {
  const w = normaliseWeights({ technicalExpertise: 50, similarExperience: 50, safetyExperience: 0, projectFamiliarity: 0, workloadCapacity: 0, availabilityDeadline: 0, collaborationSuitability: 0, deliveryReliability: 0 });
  assert.equal(w.technicalExpertise, 50);
  assert.equal(w.similarExperience, 50);
  const sum = Object.values(w).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 100) < 0.01);
});

test('missing evidence is excluded from applicableWeights and lowers confidence', () => {
  const profiles = buildCapabilityProfiles(ISSUES, USERS, TEAMS, NOW);
  const bob = profiles.find((p) => p.accountId === 'u-bob');
  const scored = scoreCandidate(bob, {
    targetLevelName: 'Technical Safety Requirement',
    targetAsil: 'D',
    requiredTokens: ['braking', 'watchdog'],
    requiredSubsystems: ['project:aeb'],
    relatedAccountIds: ['u-alice'],
    estimatedEffortHours: 4,
  }, DEFAULT_WEIGHTS, { nowMs: NOW });

  // Bob has no deliveryReliability evidence -> applicable: false
  const delivery = scored.factors.find((f) => f.key === 'deliveryReliability');
  assert.equal(delivery.applicable, false);
  assert.equal(delivery.score, null);
  assert.ok(scored.evidenceCoverage < 1);
  assert.ok(scored.confidenceScore < 100);
});

test('changing weights changes candidate ranking when factor scores justify it', () => {
  const profiles = buildCapabilityProfiles(ISSUES, USERS, TEAMS, NOW);
  const taskCtx = {
    issueKey: 'AEB-10',
    targetLevelName: 'Technical Safety Requirement',
    targetAsil: 'D',
    requiredTokens: ['braking', 'watchdog'],
    requiredSubsystems: ['project:aeb', 'braking'],
    estimatedEffortHours: 4,
  };

  const expertiseHeavy = rankCandidates(profiles, taskCtx, {
    technicalExpertise: 45,
    similarExperience: 25,
    safetyExperience: 20,
    projectFamiliarity: 5,
    workloadCapacity: 2,
    availabilityDeadline: 1,
    collaborationSuitability: 1,
    deliveryReliability: 1,
  }, { nowMs: NOW });

  const capacityHeavy = rankCandidates(profiles, taskCtx, {
    technicalExpertise: 5,
    similarExperience: 5,
    safetyExperience: 5,
    projectFamiliarity: 5,
    workloadCapacity: 40,
    availabilityDeadline: 35,
    collaborationSuitability: 2,
    deliveryReliability: 3,
  }, { nowMs: NOW });

  assert.equal(expertiseHeavy.eligibleRanked[0].accountId, 'u-alice');
  assert.notEqual(capacityHeavy.eligibleRanked[0].accountId, 'u-alice');
});

test('Stage A hard eligibility constraints cannot be bypassed by high weighted scores', () => {
  const profiles = buildCapabilityProfiles(ISSUES, USERS, TEAMS, NOW);
  const res = rankCandidates(profiles, {
    issueKey: 'AEB-1',
    targetLevelName: 'Verification',
    targetAsil: 'D',
    taskType: 'REVIEW',
    requiresIndependence: true,
    authorAccountId: 'u-alice',
    requiredTokens: ['braking', 'watchdog'],
  }, DEFAULT_WEIGHTS, { nowMs: NOW });

  // Alice (author), Bob (shares team-aeb with Alice), and Inactive User must all be ineligible
  const eligibleIds = res.eligibleRanked.map((c) => c.accountId);
  assert.ok(!eligibleIds.includes('u-alice'));
  assert.ok(!eligibleIds.includes('u-bob'));
  assert.ok(!eligibleIds.includes('u-inactive'));
  assert.ok(eligibleIds.includes('u-carol'));
});

test('workload-aware allocation avoids overloading top engineer and enforces independence', () => {
  const profiles = buildCapabilityProfiles(ISSUES, USERS, TEAMS, NOW);
  const tasks = [
    { id: 'T1', title: 'Remediate braking watchdog', targetLevelName: 'Technical Safety Requirement', asil: 'D', taskType: 'REMEDIATION', estimatedEffortHours: 8, dependencies: [], executionPhase: 1 },
    { id: 'T2', title: 'Verify braking watchdog', targetLevelName: 'Verification', asil: 'D', taskType: 'VERIFICATION', estimatedEffortHours: 6, dependencies: ['T1'], executionPhase: 2 },
    { id: 'T3', title: 'Independent ASIL D review', targetLevelName: 'Safety Goal', asil: 'D', taskType: 'REVIEW', requiresIndependence: true, estimatedEffortHours: 3, dependencies: ['T2'], executionPhase: 3 },
  ];

  const alloc = allocateTeamWorkflow({ tasks, profiles, finding: { key: 'AEB-1', asil: 'D' }, nowMs: NOW });
  assert.equal(alloc.assignments.length, 3);
  assert.ok(alloc.estimatedTotalCompletionHours >= 17);
  const t1Owner = alloc.assignments[0].assigneeAccountId;
  const t3Owner = alloc.assignments[2].assigneeAccountId;
  assert.notEqual(t1Owner, t3Owner);
  assert.equal(alloc.independenceCompliant, true);
});

test('counterfactual scenario comparison produces distinct strategies', () => {
  const profiles = buildCapabilityProfiles(ISSUES, USERS, TEAMS, NOW);
  const tasks = [
    { id: 'T1', title: 'Remediate braking watchdog', targetLevelName: 'Technical Safety Requirement', asil: 'D', taskType: 'REMEDIATION', estimatedEffortHours: 4, dependencies: [], executionPhase: 1 },
  ];
  const cmp = compareAllocationScenarios({ tasks, profiles, finding: { key: 'AEB-1', asil: 'D' }, nowMs: NOW });
  assert.ok(cmp.scenarios.balanced);
  assert.ok(cmp.scenarios.expertise_first);
  assert.ok(cmp.scenarios.deadline_first);
  assert.equal(cmp.scenarios.expertise_first.assignments[0].assigneeAccountId, 'u-alice');
  assert.notEqual(cmp.scenarios.deadline_first.assignments[0].assigneeAccountId, 'u-alice');
});

test('graceful handling of empty/incomplete Jira data without throwing', () => {
  const intel = buildEngineeringIntelligence({
    finding: { key: 'AEB-99', ruleId: 'VER-001', asil: 'B', message: 'Missing test' },
    projectIssues: [],
    assignableUsers: [],
    nowMs: NOW,
  });
  assert.equal(intel.candidateRanking.insufficientData, true);
  assert.equal(intel.dataCoverageSummary.assignableCount, 0);
});

test('auditable decision recording and controlled outcome feedback', () => {
  let log = recordAllocationDecision([], {
    byAccountId: 'u-carol',
    byName: 'Carol',
    issueKey: 'AEB-1',
    ruleId: 'VER-001',
    action: 'OVERRIDE',
    recommendedAccountId: 'u-alice',
    chosenAccountId: 'u-bob',
    reason: 'Alice on HIL bench',
  });
  assert.equal(log.length, 1);
  const summary = evaluateOutcomeFeedback(log, ISSUES);
  assert.equal(summary.overrideCount, 1);
  const prop = proposeWeightAdjustment(summary, DEFAULT_WEIGHTS);
  assert.equal(prop.readyForProposal, false);
});
