'use strict';

const INDEPENDENCE_OUTCOME = Object.freeze({
  ELIGIBLE: 'ELIGIBLE',
  INELIGIBLE: 'INELIGIBLE',
  POTENTIAL_CONFLICT: 'POTENTIAL_CONFLICT',
  INSUFFICIENT_ORGANISATIONAL_INFO: 'INSUFFICIENT_ORGANISATIONAL_INFO',
  HUMAN_CONFIRMATION_REQUIRED: 'HUMAN_CONFIRMATION_REQUIRED',
});

/**
 * Configurable reviewer independence assessment.
 * Never reduces independence to team membership alone and never silently
 * passes when organisational information is unavailable.
 * @param {any} [params]
 */
function assessReviewerIndependence({
  authorAccountId = null,
  reviewerAccountId = null,
  modifierAccountIds = [],
  authorTeams = null,
  reviewerTeams = null,
  highestAsil = 'QM',
  confirmationMeasure = 'CHANGE_IMPACT_REVIEW',
  orgPolicy = null,
} = {}) {
  const needsCrossTeam = highestAsil === 'C' || highestAsil === 'D';
  const reasons = [];
  const caveats = [];

  if (!authorAccountId) {
    return {
      outcome: INDEPENDENCE_OUTCOME.HUMAN_CONFIRMATION_REQUIRED,
      passedMandatoryChecks: true,
      requiredLevel: needsCrossTeam ? 'I2/I3' : 'I1',
      reasons: ['Work product has no recorded author in Jira.'],
      caveats: ['Verify reviewer was not the author of the work product.'],
      requiresHumanConfirmation: true,
      confirmationMeasure,
    };
  }

  if (reviewerAccountId && authorAccountId === reviewerAccountId) {
    return {
      outcome: INDEPENDENCE_OUTCOME.INELIGIBLE,
      passedMandatoryChecks: false,
      requiredLevel: needsCrossTeam ? 'I2/I3' : 'I1',
      reasons: [`Self-review is prohibited for ASIL ${highestAsil} (${confirmationMeasure}).`],
      caveats: [],
      requiresHumanConfirmation: false,
      confirmationMeasure,
    };
  }

  if (reviewerAccountId && (modifierAccountIds || []).includes(reviewerAccountId)) {
    return {
      outcome: needsCrossTeam ? INDEPENDENCE_OUTCOME.INELIGIBLE : INDEPENDENCE_OUTCOME.POTENTIAL_CONFLICT,
      passedMandatoryChecks: !needsCrossTeam,
      requiredLevel: needsCrossTeam ? 'I2/I3' : 'I1',
      reasons: ['Candidate modified this work product and has a conflict of interest.'],
      caveats: [],
      requiresHumanConfirmation: !needsCrossTeam,
      confirmationMeasure,
    };
  }

  if (!needsCrossTeam) {
    return {
      outcome: INDEPENDENCE_OUTCOME.ELIGIBLE,
      passedMandatoryChecks: true,
      requiredLevel: 'I1',
      reasons: [`Peer review independence satisfied for ASIL ${highestAsil}.`],
      caveats: [],
      requiresHumanConfirmation: false,
      confirmationMeasure,
    };
  }

  // ASIL C/D requires organisational/team independence check
  const aAvail = authorTeams && authorTeams.available;
  const rAvail = reviewerTeams && reviewerTeams.available;
  if (!aAvail || !rAvail) {
    return {
      outcome: INDEPENDENCE_OUTCOME.INSUFFICIENT_ORGANISATIONAL_INFO,
      passedMandatoryChecks: true,
      requiredLevel: highestAsil === 'D' ? 'I3' : 'I2',
      reasons: ['Teamwork Graph organisational team data is unavailable.'],
      caveats: ['Cannot verify cross-team or reporting-line independence automatically; human confirmation required.'],
      requiresHumanConfirmation: true,
      confirmationMeasure,
    };
  }

  const rIds = new Set((reviewerTeams.teams || []).map((t) => t.id).filter(Boolean));
  const shared = (authorTeams.teams || []).filter((t) => t.id && rIds.has(t.id));
  if (shared.length > 0) {
    return {
      outcome: INDEPENDENCE_OUTCOME.INELIGIBLE,
      passedMandatoryChecks: false,
      requiredLevel: highestAsil === 'D' ? 'I3' : 'I2',
      reasons: [`Shares team (${shared.map((t) => t.name || t.id).join(', ')}) with author; violates ASIL ${highestAsil} independence.`],
      caveats: [],
      requiresHumanConfirmation: false,
      confirmationMeasure,
    };
  }

  return {
    outcome: INDEPENDENCE_OUTCOME.HUMAN_CONFIRMATION_REQUIRED,
    passedMandatoryChecks: true,
    requiredLevel: highestAsil === 'D' ? 'I3' : 'I2',
    reasons: ['No shared Teamwork Graph team detected between author and reviewer.'],
    caveats: ['Differing Jira/Teamwork Graph teams alone do not prove independent reporting lines; confirm organisational independence.'],
    requiresHumanConfirmation: true,
    confirmationMeasure,
  };
}

module.exports = {
  INDEPENDENCE_OUTCOME,
  assessReviewerIndependence,
};
