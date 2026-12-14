'use strict';

/**
 * Stage A — Hard Eligibility Constraints.
 * Mandatory safety, permission, and independence rules that can NEVER be
 * overridden by a high weighted suitability score.
 */
function evaluateEligibility(profile, taskContext = {}, allProfiles = []) {
  const checks = [];
  const disqualifications = [];
  const caveats = [];

  // 1. Active & Assignable in Jira project
  const isAssignable = profile && profile.active !== false && profile.assignable !== false;
  checks.push({
    constraint: 'ACTIVE_AND_ASSIGNABLE',
    mandatory: true,
    passed: isAssignable,
    reason: isAssignable
      ? 'Engineer is active and assignable in Jira project.'
      : 'Engineer is inactive or lacks Jira assignable permission in this project.',
  });
  if (!isAssignable) {
    disqualifications.push('Lacks Jira assignable permission or is inactive.');
  }

  // 2. Project restriction
  const restricted = (taskContext.restrictedAccountIds || []).includes(profile.accountId);
  checks.push({
    constraint: 'PROJECT_RESTRICTION',
    mandatory: true,
    passed: !restricted,
    reason: restricted
      ? 'Candidate is excluded by a mandatory project restriction.'
      : 'No project restriction conflict.',
  });
  if (restricted) {
    disqualifications.push('Excluded by mandatory project restriction.');
  }

  // 3. ISO 26262 Independence (ASIL C/D confirmation review or explicit requiresIndependence)
  if (taskContext.requiresIndependence) {
    const isAuthor = Boolean(taskContext.authorAccountId && profile.accountId === taskContext.authorAccountId);
    const isExcludedPeer = (taskContext.excludedAccountIds || []).includes(profile.accountId);
    let sharedTeam = false;
    let sharedTeamNames = [];

    if (taskContext.authorAccountId && profile.teams && profile.teams.available) {
      const authorProfile = (allProfiles || []).find((p) => p.accountId === taskContext.authorAccountId);
      if (authorProfile && authorProfile.teams && authorProfile.teams.available) {
        const authorTeamIds = new Set(authorProfile.teams.teams.map((t) => t.id).filter(Boolean));
        const shared = profile.teams.teams.filter((t) => t.id && authorTeamIds.has(t.id));
        if (shared.length > 0) {
          sharedTeam = true;
          sharedTeamNames = shared.map((t) => t.name || t.id);
        }
      } else {
        caveats.push('Author Teamwork Graph team membership unavailable; verify organisational independence manually.');
      }
    } else if (taskContext.authorAccountId) {
      caveats.push('Teamwork Graph team membership unavailable; verify organisational independence manually.');
    }

    const indepPassed = !isAuthor && !isExcludedPeer && !sharedTeam;
    let reason = `Meets ISO 26262 ASIL ${taskContext.targetAsil || 'C/D'} independence requirement.`;
    if (isAuthor) reason = `Self-review violation: ${profile.displayName} is the author of ${taskContext.issueKey || 'this item'}.`;
    else if (isExcludedPeer) reason = `${profile.displayName} is already assigned the remediation work for this item.`;
    else if (sharedTeam) reason = `Organisational independence violation: shares team (${sharedTeamNames.join(', ')}) with author.`;

    checks.push({
      constraint: 'ISO26262_INDEPENDENCE',
      mandatory: true,
      passed: indepPassed,
      reason,
    });
    if (!indepPassed) disqualifications.push(reason);
  }

  // 4. Optional mandatory safety qualification
  if (taskContext.enforceSafetyQualification) {
    const hasSafety = profile.safetyExperience && profile.safetyExperience.totalSafetyCompleted > 0;
    checks.push({
      constraint: 'MANDATORY_SAFETY_QUALIFICATION',
      mandatory: true,
      passed: hasSafety,
      reason: hasSafety
        ? `Has ${profile.safetyExperience.totalSafetyCompleted} completed safety artifact(s).`
        : 'No completed functional-safety artifacts on record.',
    });
    if (!hasSafety) {
      disqualifications.push('Lacks mandatory functional-safety completion history.');
    }
  }

  return {
    eligible: disqualifications.length === 0,
    checks,
    disqualifications,
    caveats,
  };
}

module.exports = {
  evaluateEligibility,
};
