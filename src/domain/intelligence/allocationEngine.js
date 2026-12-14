'use strict';

const { extractTaskRequirements } = require('./capabilityGraph');
const { DEFAULT_WEIGHTS, normaliseWeights, rankCandidates } = require('./suitabilityScoring');

function topologicalOrder(tasks = []) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const visited = new Set();
  const ordered = [];

  const visit = (t) => {
    if (!t || visited.has(t.id)) return;
    visited.add(t.id);
    for (const depId of t.dependencies || []) {
      const dep = byId.get(depId);
      if (dep) visit(dep);
    }
    ordered.push(t);
  };

  for (const t of tasks) visit(t);
  return ordered;
}

/**
 * Workload-aware, dependency-aware multi-person team allocation engine.
 * Simulates capacity updates as tasks are assigned so the top engineer is not
 * overloaded, and enforces ISO 26262 reviewer independence across tasks.
 */
function allocateTeamWorkflow({
  tasks = [],
  profiles = [],
  finding = {},
  graph = null,
  weights = DEFAULT_WEIGHTS,
  strategyName = 'Balanced',
  nowMs = Date.now(),
} = {}) {
  const appliedWeights = normaliseWeights(weights);
  const orderedTasks = topologicalOrder(tasks);

  // Clone profiles so simulated allocated hours don't mutate caller's objects
  const simProfiles = (profiles || []).map((p) => ({
    ...p,
    activeIssues: [...(p.activeIssues || [])],
  }));

  const assignedByTaskId = new Map();
  const engineerBusyUntilHour = new Map();
  const taskEndHour = new Map();
  const allocatedHoursByEngineer = new Map();
  const assignments = [];
  const bottlenecksAndRisks = [];
  let independenceCompliant = true;

  for (const task of orderedTasks) {
    const req = extractTaskRequirements({ task, finding, graph });
    const effort = req.estimatedEffortHours || 4;

    // For ASIL C/D independent review tasks, exclude engineers assigned to upstream remediation tasks
    const excluded = new Set(req.excludedAccountIds || []);
    if (req.requiresIndependence) {
      for (const depId of task.dependencies || []) {
        const depAssign = assignedByTaskId.get(depId);
        if (depAssign && depAssign.assigneeAccountId) {
          excluded.add(depAssign.assigneeAccountId);
        }
      }
      // Also exclude primary remediation owner if not directly listed in dependencies
      for (const prev of assignments) {
        if (prev.taskType === 'REMEDIATION' && prev.assigneeAccountId) {
          excluded.add(prev.assigneeAccountId);
        }
      }
    }
    req.excludedAccountIds = [...excluded];

    const ranked = rankCandidates(simProfiles, req, appliedWeights, { nowMs });
    const top = ranked.eligibleRanked[0] || null;

    // Schedule calculation (critical path respecting dependencies + engineer availability)
    let depReadyHour = 0;
    for (const depId of task.dependencies || []) {
      depReadyHour = Math.max(depReadyHour, taskEndHour.get(depId) || 0);
    }

    let assigneeAccountId = null;
    let assigneeDisplayName = 'Unassigned';
    let suitabilityScore = 0;
    let confidenceLevel = 'LOW';
    let currentWorkloadHours = 0;
    let reason = ranked.explanation;
    let startHour = depReadyHour;

    if (top) {
      assigneeAccountId = top.accountId;
      assigneeDisplayName = top.displayName;
      suitabilityScore = top.suitabilityScore;
      confidenceLevel = top.confidenceLevel;
      currentWorkloadHours = top.workload.effectiveRemainingHours;
      reason = top.summaryReasons.length
        ? `${top.displayName} (${top.suitabilityScore}/100): ${top.summaryReasons.join('; ')}.`
        : `${top.displayName} selected (${top.suitabilityScore}/100).`;

      const engFreeAt = engineerBusyUntilHour.get(assigneeAccountId) || 0;
      startHour = Math.max(depReadyHour, engFreeAt);
      engineerBusyUntilHour.set(assigneeAccountId, startHour + effort);
      allocatedHoursByEngineer.set(
        assigneeAccountId,
        (allocatedHoursByEngineer.get(assigneeAccountId) || 0) + effort,
      );

      // Update simulated active workload so subsequent tasks see reduced capacity
      const simP = simProfiles.find((p) => p.accountId === assigneeAccountId);
      if (simP) {
        simP.activeIssues.push({
          key: `SIM-${task.id}`,
          summary: task.title,
          statusCategory: 'new',
          remainingHours: effort,
          unestimated: false,
          duedate: null,
          overdue: false,
          priority: task.priority || 'Medium',
          components: [],
          labels: [],
        });
      }
    } else {
      if (req.requiresIndependence) independenceCompliant = false;
      bottlenecksAndRisks.push(`No eligible engineer for "${task.title}" (${ranked.explanation}).`);
    }

    const endHour = startHour + effort;
    taskEndHour.set(task.id, endHour);

    // Recommend independent reviewer for non-review tasks
    let reviewer = null;
    if (task.taskType !== 'REVIEW') {
      const revReq = {
        ...req,
        taskType: 'REVIEW',
        requiresIndependence: req.targetAsil === 'C' || req.targetAsil === 'D',
        excludedAccountIds: assigneeAccountId ? [assigneeAccountId] : [],
      };
      const revRanked = rankCandidates(simProfiles, revReq, appliedWeights, { nowMs });
      if (revRanked.eligibleRanked[0]) {
        const r = revRanked.eligibleRanked[0];
        reviewer = {
          accountId: r.accountId,
          displayName: r.displayName,
          suitabilityScore: r.suitabilityScore,
          independent: true,
        };
      } else if (revReq.requiresIndependence) {
        bottlenecksAndRisks.push(`No independent ASIL ${req.targetAsil} reviewer available for "${task.title}".`);
      }
    }

    const entry = {
      taskId: task.id,
      title: task.title,
      taskType: task.taskType || 'REMEDIATION',
      executionPhase: task.executionPhase || 1,
      estimatedEffortHours: effort,
      dependencies: task.dependencies || [],
      assigneeAccountId,
      assigneeDisplayName,
      suitabilityScore,
      confidenceLevel,
      currentWorkloadHours,
      reason,
      expectedStartHour: startHour,
      expectedEndHour: endHour,
      reviewer,
      rankedCandidates: ranked.eligibleRanked.slice(0, 4),
      ineligibleCandidates: ranked.ineligible,
    };
    assignedByTaskId.set(task.id, entry);
    assignments.push(entry);
  }

  const estimatedTotalCompletionHours = assignments.reduce((m, a) => Math.max(m, a.expectedEndHour), 0);
  const assignedCount = assignments.filter((a) => a.assigneeAccountId).length;
  const avgSuitabilityScore = assignedCount > 0
    ? Math.round((assignments.reduce((s, a) => s + a.suitabilityScore, 0) / assignedCount) * 100) / 100
    : 0;

  const workloadDistribution = simProfiles.map((p) => {
    const added = allocatedHoursByEngineer.get(p.accountId) || 0;
    const baseHours = p.activeIssues
      .filter((i) => !String(i.key).startsWith('SIM-'))
      .reduce((s, i) => s + (i.unestimated ? 4 : i.remainingHours || 0), 0);
    return {
      accountId: p.accountId,
      displayName: p.displayName,
      existingHours: Math.round(baseHours * 10) / 10,
      allocatedHours: added,
      projectedTotalHours: Math.round((baseHours + added) * 10) / 10,
    };
  });

  const maxLoad = workloadDistribution.reduce((m, w) => Math.max(m, w.projectedTotalHours), 0);
  if (maxLoad > 32) {
    bottlenecksAndRisks.push(`Projected workload reaches ${maxLoad}h (>32h weekly capacity) on at least one engineer.`);
  }

  return {
    strategyName,
    appliedWeights,
    assignments,
    estimatedTotalCompletionHours,
    isPlanningEstimateOnly: true,
    avgSuitabilityScore,
    workloadDistribution,
    maxProjectedWorkloadHours: maxLoad,
    independenceCompliant,
    bottlenecksAndRisks: [...new Set(bottlenecksAndRisks)],
  };
}

module.exports = {
  topologicalOrder,
  allocateTeamWorkflow,
};
