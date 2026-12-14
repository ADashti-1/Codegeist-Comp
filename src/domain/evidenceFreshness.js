'use strict';

const { LEVELS, ancestors } = require('./model');

const EVIDENCE_STATUS = {
  CURRENT: 'CURRENT',
  POTENTIALLY_STALE: 'POTENTIALLY_STALE',
  REASSESSMENT_REQUIRED: 'REASSESSMENT_REQUIRED',
  FAILED: 'FAILED',
  MISSING: 'MISSING',
  AWAITING_APPROVAL: 'AWAITING_APPROVAL',
};

const VERIFICATION_STATES = Object.freeze({
  NOT_PLANNED: 'NOT_PLANNED',
  PLANNED: 'PLANNED',
  EXECUTED: 'EXECUTED',
  PASSED: 'PASSED',
  FAILED: 'FAILED',
  INCONCLUSIVE: 'INCONCLUSIVE',
  EVIDENCE_INCOMPLETE: 'EVIDENCE_INCOMPLETE',
  INVALIDATED_BY_CHANGE: 'INVALIDATED_BY_CHANGE',
});

const VERIFICATION_METHODS = Object.freeze({
  REVIEW: 'REVIEW',
  ANALYSIS: 'ANALYSIS',
  SIMULATION: 'SIMULATION',
  TESTING: 'TESTING',
  INSPECTION: 'INSPECTION',
});

function parseMs(iso) {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

/**
 * Evaluates evidence provenance and freshness across the safety graph.
 * Preserves full append-only `reassessmentHistory` and never fabricates
 * external CI/GitHub results when integrations are unavailable.
 */
function evaluateEvidenceFreshness(graph, historyRecords = [], signOffsByKey = {}, devArtifactsByKey = {}) {
  const historyByTest = new Map();
  for (const rec of historyRecords || []) {
    if (!rec || !rec.issueKey) continue;
    if (!historyByTest.has(rec.issueKey)) historyByTest.set(rec.issueKey, []);
    historyByTest.get(rec.issueKey).push(rec);
  }
  for (const list of historyByTest.values()) {
    list.sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
  }

  const items = [];

  // 1. Evaluate all verification test nodes
  for (const testNode of graph.nodes.values()) {
    if (testNode.level !== LEVELS.VERIFICATION) continue;

    const up = ancestors(graph, testNode.key);
    const reqs = up.filter((n) => n.level === LEVELS.FSR || n.level === LEVELS.TSR || n.level === LEVELS.SAFETY_GOAL);
    const impls = up.filter((n) => n.level === LEVELS.IMPLEMENTATION);
    const history = historyByTest.get(testNode.key) || [];
    const latestHist = history.length ? history[history.length - 1] : null;

    const devInfo = devArtifactsByKey[testNode.key] ||
      impls.map((i) => devArtifactsByKey[i.key]).find(Boolean) || {
        pullRequests: [],
        commits: [],
        builds: [],
        available: false,
      };

    const implSignOffs = impls.flatMap((i) => signOffsByKey[i.key] || []);
    const testSignOffs = signOffsByKey[testNode.key] || [];
    const allApprovals = [...testSignOffs, ...implSignOffs];
    const latestApproval = allApprovals.length ? allApprovals[allApprovals.length - 1] : null;

    const evidenceTimestamp = (latestHist && latestHist.at) || testNode.updated || null;
    const evidenceMs = parseMs(evidenceTimestamp);

    const implChangedAfter = impls.some((i) => {
      const m = parseMs(i.updated);
      return m !== null && evidenceMs !== null && m > evidenceMs;
    });
    const reqChangedAfter = reqs.some((r) => {
      const m = parseMs(r.updated);
      return m !== null && evidenceMs !== null && m > evidenceMs;
    });

    const explicitReassess = latestHist && latestHist.status === EVIDENCE_STATUS.REASSESSMENT_REQUIRED;
    const isFailed = testNode.testFailed || (latestHist && latestHist.result === 'FAILED');
    const needsHighAsilApproval =
      (testNode.asil === 'C' || testNode.asil === 'D') &&
      (!latestApproval || latestApproval.decision === 'REJECTED');

    let freshnessStatus = EVIDENCE_STATUS.CURRENT;
    let freshnessReason = 'Verification is current with linked requirements and implementation.';

    if (isFailed) {
      freshnessStatus = EVIDENCE_STATUS.FAILED;
      freshnessReason = 'Verification test failed; defect resolution and re-execution required.';
    } else if (explicitReassess || implChangedAfter) {
      freshnessStatus = EVIDENCE_STATUS.REASSESSMENT_REQUIRED;
      freshnessReason = explicitReassess
        ? latestHist.notes || 'Explicitly flagged for reassessment.'
        : 'Linked implementation was updated after this verification record.';
    } else if (reqChangedAfter) {
      freshnessStatus = EVIDENCE_STATUS.POTENTIALLY_STALE;
      freshnessReason = 'Upstream requirement was updated after this verification record.';
    } else if (testNode.statusCategory !== 'done' || needsHighAsilApproval) {
      freshnessStatus = EVIDENCE_STATUS.AWAITING_APPROVAL;
      freshnessReason =
        testNode.statusCategory !== 'done'
          ? 'Test execution is not yet marked Done.'
          : `ASIL ${testNode.asil} change requires approved impact sign-off.`;
    }

    const hasExecEvidence = Boolean(latestHist && (latestHist.executionId || latestHist.buildRef || latestHist.commitRef));
    const verificationState = isFailed
      ? VERIFICATION_STATES.FAILED
      : explicitReassess || implChangedAfter
        ? VERIFICATION_STATES.INVALIDATED_BY_CHANGE
        : testNode.statusCategory !== 'done'
          ? VERIFICATION_STATES.PLANNED
          : hasExecEvidence
            ? VERIFICATION_STATES.PASSED
            : VERIFICATION_STATES.EVIDENCE_INCOMPLETE;

    items.push({
      id: `EV:${testNode.key}`,
      testKey: testNode.key,
      summary: testNode.summary,
      asil: testNode.asil || 'n/a',
      requirementKeys: reqs.map((r) => r.key),
      implementationKeys: impls.map((i) => i.key),
      createdAt: evidenceTimestamp,
      buildRef: (latestHist && latestHist.buildRef) || (devInfo.builds && devInfo.builds[0]) || null,
      commitRef: (latestHist && latestHist.commitRef) || (devInfo.commits && devInfo.commits[0]) || null,
      pullRequests: devInfo.pullRequests || [],
      executionId: (latestHist && latestHist.executionId) || `JIRA-${testNode.key}`,
      testResult: isFailed ? 'FAILED' : testNode.statusCategory === 'done' ? 'PASSED' : 'PENDING',
      testConfig: (latestHist && latestHist.config) || 'HIL / Jira Test Case',
      verificationMethod: (latestHist && latestHist.method) || VERIFICATION_METHODS.TESTING,
      verificationLevel: testNode.asil ? `ASIL ${testNode.asil} Verification` : 'Verification',
      softwareVersion: (latestHist && latestHist.softwareVersion) || null,
      hardwareVersion: (latestHist && latestHist.hardwareVersion) || null,
      acceptanceCriteria: (latestHist && latestHist.acceptanceCriteria) || 'Linked requirement acceptance criteria',
      approvalState: latestApproval ? latestApproval.decision : 'UNAPPROVED',
      verificationState,
      freshnessStatus,
      freshnessReason,
      approvalRecord: latestApproval,
      reassessmentHistory: history,
    });
  }

  // 2. Surface MISSING evidence for requirements that have no linked test
  for (const n of graph.nodes.values()) {
    if (n.level !== LEVELS.FSR && n.level !== LEVELS.TSR) continue;
    const hasTest = [...(graph.children.get(n.key) || [])].some((ck) => {
      const c = graph.nodes.get(ck);
      return c && c.level === LEVELS.VERIFICATION;
    });
    if (!hasTest) {
      items.push({
        id: `EV:MISSING:${n.key}`,
        testKey: null,
        summary: `Missing verification for ${n.key}: ${n.summary}`,
        asil: n.asil || 'n/a',
        requirementKeys: [n.key],
        implementationKeys: [],
        createdAt: null,
        buildRef: null,
        commitRef: null,
        pullRequests: [],
        executionId: null,
        testResult: 'MISSING',
        testConfig: null,
        freshnessStatus: EVIDENCE_STATUS.MISSING,
        freshnessReason: `Requirement ${n.key} has no linked verification test (VER-001).`,
        approvalRecord: null,
        reassessmentHistory: [],
      });
    }
  }

  const summary = {
    total: items.length,
    current: items.filter((i) => i.freshnessStatus === EVIDENCE_STATUS.CURRENT).length,
    potentiallyStale: items.filter((i) => i.freshnessStatus === EVIDENCE_STATUS.POTENTIALLY_STALE).length,
    reassessmentRequired: items.filter((i) => i.freshnessStatus === EVIDENCE_STATUS.REASSESSMENT_REQUIRED).length,
    failed: items.filter((i) => i.freshnessStatus === EVIDENCE_STATUS.FAILED).length,
    missing: items.filter((i) => i.freshnessStatus === EVIDENCE_STATUS.MISSING).length,
    awaitingApproval: items.filter((i) => i.freshnessStatus === EVIDENCE_STATUS.AWAITING_APPROVAL).length,
  };

  return { items, summary };
}

module.exports = {
  EVIDENCE_STATUS,
  VERIFICATION_STATES,
  VERIFICATION_METHODS,
  evaluateEvidenceFreshness,
};
