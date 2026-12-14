'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildGraph } = require('../src/domain/model');
const { demoAsIssues } = require('../src/domain/demo-data');
const { buildLiveChangeImpact, IMPACT_CATEGORIES, formatImpactMarkdown } = require('../src/domain/changeImpact');

test('buildLiveChangeImpact classifies direct, indirect, potential, and unrelated items without invalidating unrelated evidence', () => {
  const g = buildGraph(demoAsIssues('AEB'));
  const evidence = [
    { id: 'EV:AEB-18', testKey: 'AEB-18', requirementKeys: ['AEB-11'], implementationKeys: ['AEB-14'], freshnessStatus: 'FAILED' },
    { id: 'EV:AEB-17', testKey: 'AEB-17', requirementKeys: ['AEB-10'], implementationKeys: ['AEB-13'], freshnessStatus: 'CURRENT' },
  ];
  const res = buildLiveChangeImpact(g, 'AEB-14', evidence, null);
  assert.equal(res.inSafetyScope, true);
  assert.ok(res.counts.direct >= 2);
  assert.ok(res.counts.indirect >= 2);
  assert.ok(res.counts.noDemonstratedImpact >= 1);

  const unrelated = res.affectedItems.find((i) => i.key === 'AEB-13');
  assert.equal(unrelated.category, IMPACT_CATEGORIES.NO_DEMONSTRATED_IMPACT);

  // Unrelated evidence AEB-17 should NOT be in affectedEvidence
  assert.ok(res.affectedEvidence.some((e) => e.testKey === 'AEB-18'));
  assert.ok(!res.affectedEvidence.some((e) => e.testKey === 'AEB-17'));

  const md = formatImpactMarkdown(res);
  assert.ok(md.includes('AEB-14'));
});
