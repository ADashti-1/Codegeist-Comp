'use strict';

/**
 * Workload-aware capacity & availability analysis.
 * Uses actual Jira remaining time estimates where available rather than ticket count,
 * and explicitly discloses missing estimates.
 */
function analyzeWorkload(profile, { nowMs = Date.now(), weeklyCapacityHours = 32, taskEstimatedHours = 4, taskDeadlineIso = null } = {}) {
  const active = (profile && profile.activeIssues) || [];
  let knownRemainingHours = 0;
  let estimatedActiveCount = 0;
  let unestimatedActiveCount = 0;
  let overdueCount = 0;
  let highPriorityCount = 0;
  let inProgressCount = 0;

  for (const item of active) {
    if (item.statusCategory === 'indeterminate') inProgressCount += 1;
    if (item.overdue) overdueCount += 1;
    const prio = String(item.priority || '').toLowerCase();
    if (prio === 'highest' || prio === 'high' || prio === 'blocker' || prio === 'critical') {
      highPriorityCount += 1;
    }
    if (!item.unestimated && typeof item.remainingHours === 'number') {
      knownRemainingHours += item.remainingHours;
      estimatedActiveCount += 1;
    } else {
      unestimatedActiveCount += 1;
    }
  }

  knownRemainingHours = Math.round(knownRemainingHours * 10) / 10;
  const estimateCoverage = active.length > 0 ? Math.round((estimatedActiveCount / active.length) * 100) / 100 : 1;
  const effectiveRemainingHours = Math.round((knownRemainingHours + unestimatedActiveCount * 4) * 10) / 10;
  const availableCapacityHours = Math.max(0, Math.round((weeklyCapacityHours - effectiveRemainingHours) * 10) / 10);

  const overallocationReasons = [];
  if (effectiveRemainingHours > weeklyCapacityHours) {
    overallocationReasons.push(`${effectiveRemainingHours}h effective remaining work exceeds ${weeklyCapacityHours}h weekly capacity`);
  }
  if (overdueCount >= 2) {
    overallocationReasons.push(`${overdueCount} overdue active task(s)`);
  }
  const overallocated = overallocationReasons.length > 0;

  const dataLimitations = [];
  if (unestimatedActiveCount > 0) {
    dataLimitations.push(`${unestimatedActiveCount} of ${active.length} active issue(s) lack Jira time estimates (4h/issue fallback used).`);
  }

  // Capacity score (0-100): based on remaining hours vs weekly capacity + task size
  const projectedLoad = effectiveRemainingHours + (taskEstimatedHours || 0);
  const utilization = weeklyCapacityHours > 0 ? projectedLoad / weeklyCapacityHours : 1;
  const capacityScore = Math.max(0, Math.min(100, Math.round(100 - utilization * 65)));

  // Availability & deadline compatibility score (0-100)
  let availabilityScore = 90 - overdueCount * 22 - inProgressCount * 8 - highPriorityCount * 6;
  if (taskDeadlineIso && !Number.isNaN(Date.parse(taskDeadlineIso))) {
    const daysUntilDue = Math.max(0, (Date.parse(taskDeadlineIso) - nowMs) / 86400000);
    const hoursNeeded = effectiveRemainingHours + (taskEstimatedHours || 4);
    const feasibleHours = Math.max(4, daysUntilDue * 6);
    if (hoursNeeded > feasibleHours) {
      availabilityScore -= Math.min(35, Math.round(((hoursNeeded - feasibleHours) / feasibleHours) * 30));
    }
  }
  availabilityScore = Math.max(0, Math.min(100, Math.round(availabilityScore)));

  return {
    accountId: profile.accountId,
    displayName: profile.displayName,
    activeCount: active.length,
    inProgressCount,
    overdueCount,
    highPriorityCount,
    knownRemainingHours,
    effectiveRemainingHours,
    availableCapacityHours,
    estimatedActiveCount,
    unestimatedActiveCount,
    estimateCoverage,
    overallocated,
    overallocationReasons,
    dataLimitations,
    capacityScore,
    availabilityScore,
    evidenceAvailable: Boolean(profile.assignable || active.length > 0),
  };
}

function analyzeTeamWorkloads(profiles = [], options = {}) {
  return (profiles || []).map((p) => analyzeWorkload(p, options));
}

module.exports = {
  analyzeWorkload,
  analyzeTeamWorkloads,
};
