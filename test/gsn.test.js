'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildGraph } = require('../src/domain/model');
const { demoAsIssues } = require('../src/domain/demo-data');
const { evaluateEvidenceFreshness } = require('../src/domain/evidenceFreshness');
const { buildStarterGsn, evaluateGsnDynamics, generateGsnProposals, exportGsnMarkdown } = require('../src/domain/gsn');

test('GSN builder evaluates dynamic status, generates AI proposals, and exports Markdown', () => {
  const g = buildGraph(demoAsIssues('AEB'));
  const freshness = evaluateEvidenceFreshness(g, [], {}, {});
  const starter = buildStarterGsn(g, 'AEB');
  assert.ok(starter.nodes.length >= 3);

  const evaluated = evaluateGsnDynamics(starter, g, freshness);
  assert.ok(evaluated.nodes.some((n) => n.dynamicStatus === 'EVIDENCE_FAILED' || n.dynamicStatus === 'TRACEABILITY_LOST' || n.dynamicStatus === 'CURRENT'));

  const proposals = generateGsnProposals(evaluated, g, freshness);
  assert.ok(proposals.some((p) => p.source === 'AI_PROPOSAL'));

  const md = exportGsnMarkdown(evaluated);
  assert.ok(md.includes('SafetyThread GSN Safety Case'));
});
