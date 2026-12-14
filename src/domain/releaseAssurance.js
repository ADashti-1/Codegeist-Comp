'use strict';

const { REGISTRY_VERSION, DEFAULT_ORG_POLICY, mergeOrgPolicy } = require('./safetyRegistry');

const ASSURANCE_OUTCOME = Object.freeze({
  NOT_ASSESSED: 'NOT_ASSESSED',
  INSUFFICIENT_EVIDENCE: 'INSUFFICIENT_EVIDENCE',
  BLOCKED: 'BLOCKED',
  CONDITIONAL_ENGINEERING_APPROVAL_REQUIRED: 'CONDITIONAL_ENGINEERING_APPROVAL_REQUIRED',
  EVIDENCE_COMPLETE_SUBJECT_TO_AUTHORISED_APPROVAL: 'EVIDENCE_COMPLETE_SUBJECT_TO_AUTHORISED_APPROVAL',
});

/**
 * Evidence-based Release Assurance Assessment.
 * A numerical score NEVER overrides a mandatory safety blocker.
 * @param {any} [params]
 */
function assessReleaseAssurance({ graph, readiness, freshnessItems = [], gsnDoc = null, policy = null } = {}) {
  const activePolicy = mergeOrgPolicy(policy);
  const gaps = (readiness && readiness.gaps) || [];
  const blockers = gaps.filter((g) => g.severity === 'blocker');
  const majors = gaps.filter((g) => g.severity === 'major');

  const staleItems = (freshnessItems || []).filter(
    (i) => i.freshnessStatus === 'REASSESSMENT_REQUIRED' || i.freshnessStatus === 'FAILED',
  );
  const unconfirmedDecomps = gaps.filter((g) => g.ruleId === 'ASIL-002');

  const mandatoryBlockers = [
    ...blockers.map((b) => `${b.ruleId} on ${b.key}: ${b.message}`),
    ...(activePolicy.blockReleaseOnStaleEvidence
      ? staleItems.map((s) => `Evidence ${s.testKey} is ${s.freshnessStatus}: ${s.freshnessReason}`)
      : []),
  ];

  const itemsRequiringHumanApproval = [
    ...majors.map((m) => `${m.ruleId} on ${m.key}: ${m.message}`),
    ...unconfirmedDecomps.map((d) => `ASIL decomposition on ${d.key} requires qualified safety engineer sign-off.`),
  ];

  let outcome;
  if (!graph || !graph.nodes || graph.nodes.size === 0) {
    outcome = ASSURANCE_OUTCOME.NOT_ASSESSED;
  } else if (mandatoryBlockers.length > 0) {
    outcome = ASSURANCE_OUTCOME.BLOCKED;
  } else if ((readiness && readiness.verificationCoverage < 100) || (freshnessItems || []).some((i) => i.verificationState === 'EVIDENCE_INCOMPLETE')) {
    outcome = ASSURANCE_OUTCOME.INSUFFICIENT_EVIDENCE;
  } else if (itemsRequiringHumanApproval.length > 0) {
    outcome = ASSURANCE_OUTCOME.CONDITIONAL_ENGINEERING_APPROVAL_REQUIRED;
  } else {
    outcome = ASSURANCE_OUTCOME.EVIDENCE_COMPLETE_SUBJECT_TO_AUTHORISED_APPROVAL;
  }

  return {
    outcome,
    registryVersion: REGISTRY_VERSION,
    policyVersion: activePolicy.policyVersion || DEFAULT_ORG_POLICY.policyVersion,
    numericalScore: readiness ? readiness.score : 0,
    mandatoryBlockers: [...new Set(mandatoryBlockers)],
    itemsRequiringHumanApproval: [...new Set(itemsRequiringHumanApproval)],
    dimensions: {
      traceabilityCompleteness: readiness ? readiness.score : 0,
      verificationCoverage: readiness ? readiness.verificationCoverage : 0,
      openBlockers: blockers.length,
      staleOrFailedEvidence: staleItems.length,
      unconfirmedDecompositions: unconfirmedDecomps.length,
      gsnClaimsCount: gsnDoc && gsnDoc.nodes ? gsnDoc.nodes.length : 0,
    },
    disclaimer: 'Engineering support assessment only — does not constitute formal ISO 26262 safety approval or release certification.',
  };
}

module.exports = {
  ASSURANCE_OUTCOME,
  assessReleaseAssurance,
};
