'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildGraph } = require('../src/domain/model');
const { evaluateEvidenceFreshness, EVIDENCE_STATUS } = require('../src/domain/evidenceFreshness');

test('evaluateEvidenceFreshness flags passing test as REASSESSMENT_REQUIRED when linked implementation changes and preserves history', () => {
  const mk = (key, labels, links, cat, updated) => ({
    key,
    fields: {
      summary: key,
      labels,
      updated,
      status: { name: cat === 'done' ? 'Done' : 'In Progress', statusCategory: { key: cat } },
      issuelinks: links.map((k) => ({ type: { name: 'Relates' }, outwardIssue: { key: k } })),
    },
  });

  const g = buildGraph([
    mk('R-1', ['fusa-tsr', 'asil-d'], ['I-1', 'T-1'], 'done', '2026-01-01T00:00:00.000Z'),
    mk('I-1', ['fusa-impl'], ['R-1', 'T-1'], 'done', '2026-01-10T00:00:00.000Z'),
    mk('T-1', ['fusa-test'], ['R-1', 'I-1'], 'done', '2026-01-05T00:00:00.000Z'),
    mk('R-2', ['fusa-fsr'], [], 'done', '2026-01-01T00:00:00.000Z'),
  ]);

  const history = [
    { issueKey: 'T-1', at: '2026-01-05T00:00:00.000Z', result: 'PASSED', executionId: 'EXEC-1' },
  ];

  const report = evaluateEvidenceFreshness(g, history, {}, {});
  const t1 = report.items.find((i) => i.testKey === 'T-1');
  assert.equal(t1.freshnessStatus, EVIDENCE_STATUS.REASSESSMENT_REQUIRED);
  assert.equal(t1.reassessmentHistory.length, 1);

  const missing = report.items.find((i) => i.freshnessStatus === EVIDENCE_STATUS.MISSING);
  assert.ok(missing);
});
