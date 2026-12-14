'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildGraph } = require('../src/domain/model');
const { previewQuickFix, checkDuplicateIssue } = require('../src/domain/quickFixes');

test('previewQuickFix returns pre-execution impact and compliance guardrail', () => {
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

  const preview = previewQuickFix({
    actionType: 'CREATE_VERIFICATION_TASK',
    issueKey: 'AEB-3',
    ruleId: 'VER-001',
    graph,
  });

  assert.equal(preview.requiresApproval, true);
  assert.ok(preview.whatWillChange.includes('AEB-3'));
  assert.ok(preview.affectedIssues.includes('AEB-3'));
  assert.ok(preview.complianceGuardrail.includes('never automatically certifies'));
});

test('checkDuplicateIssue detects exact summary or linked label duplicates', () => {
  const existing = [
    { key: 'AEB-10', fields: { summary: 'Verify AEB-3: Brake torque limiter', labels: ['fusa-test'] } },
  ];
  const dup = checkDuplicateIssue(existing, { summary: 'Verify AEB-3: Brake torque limiter' });
  assert.equal(dup.isDuplicate, true);
  assert.equal(dup.existingKey, 'AEB-10');

  const notDup = checkDuplicateIssue(existing, { summary: 'Verify AEB-99: Other requirement' });
  assert.equal(notDup.isDuplicate, false);
});
