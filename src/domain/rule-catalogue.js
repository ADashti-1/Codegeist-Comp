/**
 * Plain-language catalogue of the traceability rules in model.findGaps, shown
 * in the cockpit's Rules tab. Read-only documentation: nothing here changes
 * how findings are produced.
 *
 * severity: 'blocker', 'major', or 'asil' (blocker for ASIL C/D items, major
 * below). The ISO 26262 reference is taken from RULE_REFS so the two cannot
 * drift; test/model.test.js checks this list against the engine.
 */

'use strict';

const { RULE_REFS } = require('./model');

const RULES = [
  { id: 'HAZ-001', scope: 'Hazard', checks: 'Every hazard is mitigated by at least one safety goal.', severity: 'blocker' },
  { id: 'SG-001', scope: 'Safety goal', checks: 'Every safety goal has an ASIL from the HARA (label asil-a to asil-d, or asil-qm).', severity: 'blocker' },
  { id: 'SG-002', scope: 'Safety goal', checks: 'Every safety goal is refined into at least one functional safety requirement.', severity: 'blocker' },
  { id: 'FSR-001', scope: 'FSR', checks: 'Every functional safety requirement is refined into a technical safety requirement or an implementing work item.', severity: 'asil' },
  { id: 'TSR-001', scope: 'TSR', checks: 'Every technical safety requirement has an implementing work item.', severity: 'asil' },
  { id: 'IMPL-001', scope: 'Implementation', checks: 'Every implementation item traces to a safety requirement (no unspecified functionality).', severity: 'major' },
  { id: 'IMPL-002', scope: 'Implementation', checks: 'An ASIL C/D implementation marked done has at least one passed verification test, its own or its requirement’s.', severity: 'major' },
  { id: 'VER-001', scope: 'FSR, TSR', checks: 'Every requirement has at least one verification test.', severity: 'asil' },
  { id: 'VER-002', scope: 'FSR, TSR', checks: 'None of the requirement’s verification tests has failed.', severity: 'blocker' },
  { id: 'VER-003', scope: 'FSR, TSR', checks: 'An ASIL C/D requirement has at least one passed verification test.', severity: 'major' },
  { id: 'VER-004', scope: 'FSR, TSR', checks: 'No test that passed before an upstream change (a suspect test) is still waiting for its re-run.', severity: 'asil' },
  { id: 'ASIL-001', scope: 'Any refining item', checks: 'No item has a lower ASIL than the item it refines, unless an ASIL decomposition is declared (label asil-decomposed).', severity: 'blocker' },
  { id: 'ASIL-002', scope: 'Decomposed items', checks: 'A declared decomposition has a redundant partner under the same parent that completes a valid ISO 26262-9 scheme.', severity: 'blocker' },
];

const RULE_CATALOGUE = Object.freeze(RULES.map((r) => Object.freeze({ ...r, ref: RULE_REFS[r.id] || '' })));

module.exports = { RULE_CATALOGUE };
