'use strict';

/**
 * Auditable human decision recording and controlled outcome feedback.
 * Never silently rewrites scoring weights or equates rejection with incompetence.
 */
function recordAllocationDecision(existingLog = [], decision = {}) {
  const entry = {
    id: `DEC-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    at: decision.at || new Date().toISOString(),
    byAccountId: decision.byAccountId || null,
    byName: decision.byName || 'Engineer',
    issueKey: decision.issueKey || '',
    ruleId: decision.ruleId || '',
    taskId: decision.taskId || null,
    action: decision.action || 'ACCEPT', // ACCEPT | OVERRIDE | REJECT | ADD_COLLABORATOR
    recommendedAccountId: decision.recommendedAccountId || null,
    chosenAccountId: decision.chosenAccountId || null,
    collaboratorAccountIds: decision.collaboratorAccountIds || [],
    reason: String(decision.reason || '').slice(0, 1000),
    profileId: decision.profileId || 'balanced',
    weightsSnapshot: decision.weightsSnapshot || null,
  };
  return [entry, ...(existingLog || [])].slice(0, 200);
}

function evaluateOutcomeFeedback(decisionHistory = [], projectIssues = []) {
  const totalDecisions = (decisionHistory || []).length;
  const accepted = (decisionHistory || []).filter((d) => d.action === 'ACCEPT').length;
  const overridden = (decisionHistory || []).filter((d) => d.action === 'OVERRIDE' || d.action === 'REJECT').length;

  const byKey = new Map((projectIssues || []).map((i) => [i.key, i]));
  let completedLinkedCount = 0;
  let estimateSamples = 0;
  let accuracySum = 0;

  for (const d of decisionHistory || []) {
    const issue = byKey.get(d.issueKey);
    if (!issue) continue;
    const f = issue.fields || {};
    const statusCat = (f.status && f.status.statusCategory && f.status.statusCategory.key) || issue.statusCategory;
    if (statusCat === 'done') {
      completedLinkedCount += 1;
      const orig = typeof f.timeoriginalestimate === 'number' ? f.timeoriginalestimate : issue.timeOriginalEstimateSeconds;
      const spent = typeof f.timespent === 'number' ? f.timespent : issue.timeSpentSeconds;
      if (orig > 0 && spent > 0) {
        estimateSamples += 1;
        accuracySum += Math.min(2, Math.max(0.2, orig / spent));
      }
    }
  }

  return {
    totalDecisions,
    acceptedCount: accepted,
    overrideCount: overridden,
    acceptanceRate: totalDecisions > 0 ? Math.round((accepted / totalDecisions) * 100) : null,
    completedLinkedCount,
    estimateAccuracyAvg: estimateSamples > 0 ? Math.round((accuracySum / estimateSamples) * 100) / 100 : null,
    governanceNote: 'Overrides reflect engineering context not captured in Jira and do not penalise candidate competence.',
  };
}

function proposeWeightAdjustment(outcomeSummary = {}, currentWeights = {}) {
  const completed = outcomeSummary.completedLinkedCount || 0;
  if (completed < 5) {
    return {
      readyForProposal: false,
      reason: `Need at least 5 completed outcome-tracked decisions before proposing weight adjustments (currently ${completed}).`,
      proposedWeights: null,
    };
  }
  return {
    readyForProposal: true,
    reason: 'Sufficient outcome history exists for human-reviewed weight calibration.',
    proposedWeights: { ...currentWeights },
    reversible: true,
  };
}

module.exports = {
  recordAllocationDecision,
  evaluateOutcomeFeedback,
  proposeWeightAdjustment,
};
