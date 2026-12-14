'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildGraph, findGaps } = require('../src/domain/model');
const { calculateTeamWorkload, recommendAssigneesAndCollaborators, generateWorkflowPlan } = require('../src/domain/workflowOrchestrator');

const projectIssues = [
  {
    key: 'AEB-101',
    fields: {
      summary: 'Completed verification',
      status: { name: 'Done', statusCategory: { key: 'done' } },
      issuetype: { name: 'Task' },
      labels: ['fusa-test'],
      assignee: { accountId: 'user-b', displayName: 'Engineer B' },
    },
  },
  {
    key: 'AEB-102',
    fields: {
      summary: 'Heavy active task',
      status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
      issuetype: { name: 'Task' },
      priority: { name: 'Highest' },
      duedate: '2020-01-01',
      timeestimate: 36 * 3600,
      labels: ['fusa-impl'],
      assignee: { accountId: 'user-a', displayName: 'Engineer A' },
    },
  },
];

const assignableUsers = [
  { accountId: 'user-a', displayName: 'Engineer A', active: true },
  { accountId: 'user-b', displayName: 'Engineer B', active: true },
];

test('calculateTeamWorkload flags over-allocated engineer and computes remaining effort', () => {
  const profiles = calculateTeamWorkload(projectIssues, assignableUsers);
  const a = profiles.find((p) => p.accountId === 'user-a');
  const b = profiles.find((p) => p.accountId === 'user-b');
  assert.equal(a.overallocated, true);
  assert.equal(a.remainingEffortHours, 36);
  assert.equal(b.overallocated, false);
  assert.equal(b.completedTasks, 1);
});

test('recommendAssigneesAndCollaborators respects ASIL independence and workload', () => {
  const profiles = calculateTeamWorkload(projectIssues, assignableUsers);
  const rec = recommendAssigneesAndCollaborators({
    task: { targetLevelName: 'Verification', issueType: 'Task', taskType: 'REVIEW', requiredExpertise: 'Safety review' },
    workloadProfiles: profiles,
    authorAccountId: 'user-a',
    highestAsil: 'D',
  });
  assert.equal(rec.insufficientData, false);
  assert.equal(rec.suggestedAssignee.accountId, 'user-b');
  assert.ok(rec.suggestedAssignee.suitabilityExplanation.includes('Engineer B'));
});

test('generateWorkflowPlan produces dependency-ordered tasks and flags duplicate risk', () => {
  const graph = buildGraph([
    {
      key: 'AEB-3',
      fields: {
        summary: 'FSR: Brake torque limiter',
        status: { name: 'To Do', statusCategory: { key: 'new' } },
        labels: ['fusa-fsr', 'asil-d'],
        issuelinks: [],
      },
    },
  ]);
  const gaps = findGaps(graph);
  const verGap = gaps.find((g) => g.ruleId === 'VER-001');
  const profiles = calculateTeamWorkload(projectIssues, assignableUsers);
  const plan = generateWorkflowPlan({ investigation: null, finding: verGap, graph, workloadProfiles: profiles, existingIssues: [] });

  assert.equal(plan.tasks.length, 3); // Remediation + Verification + Independent Review (ASIL D)
  assert.equal(plan.tasks[0].executionPhase, 1);
  assert.equal(plan.tasks[1].executionPhase, 2);
  assert.equal(plan.tasks[2].executionPhase, 3);
  assert.equal(plan.tasks[2].requiresIndependence, true);
});
