'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildGraph } = require('../src/domain/model');
const { demoAsIssues } = require('../src/domain/demo-data');
const { buildExplorerGraph, getUpstreamDownstream } = require('../src/domain/graphExplorer');

test('buildExplorerGraph includes all node types and differentiates jira, inferred, and missing edges', () => {
  const g = buildGraph(demoAsIssues('AEB'));
  const exp = buildExplorerGraph(g, null, [{ id: 'G1', type: 'GOAL', title: 'Top Claim', jiraKeys: ['AEB-4'] }]);
  assert.ok(exp.nodes.some((n) => n.nodeType === 'hazard'));
  assert.ok(exp.nodes.some((n) => n.nodeType === 'safety_goal'));
  assert.ok(exp.nodes.some((n) => n.nodeType === 'verification_result' && n.inferred));
  assert.ok(exp.nodes.some((n) => n.nodeType === 'safety_case_claim'));
  assert.ok(exp.nodes.some((n) => n.isMissing));

  assert.ok(exp.edges.some((e) => e.relationType === 'jira'));
  assert.ok(exp.edges.some((e) => e.relationType === 'inferred' && e.inferred));
  assert.ok(exp.edges.some((e) => e.relationType === 'missing' && e.missing));

  const { upstreamIds, downstreamIds } = getUpstreamDownstream(exp.edges, 'AEB-14');
  assert.ok(upstreamIds.size > 0);
  assert.ok(downstreamIds.size > 0);
});

test('buildExplorerGraph handles empty graph and large 100+ node graph cleanly', () => {
  const empty = buildExplorerGraph(buildGraph([]), []);
  assert.equal(empty.nodes.length, 0);
  assert.equal(empty.edges.length, 0);

  const many = Array.from({ length: 105 }, (_, i) => ({
    key: `BIG-${i + 1}`,
    fields: {
      summary: `Item ${i + 1}`,
      labels: i === 0 ? ['fusa-safety-goal', 'asil-d'] : ['fusa-fsr'],
      status: { name: 'Done', statusCategory: { key: 'done' } },
      issuelinks: i > 0 ? [{ type: { name: 'Relates' }, outwardIssue: { key: 'BIG-1' } }] : [],
    },
  }));
  const large = buildExplorerGraph(buildGraph(many));
  assert.ok(large.nodes.length >= 105);
  assert.ok(large.nodes.every((n) => typeof n.x === 'number' && typeof n.y === 'number'));
});
