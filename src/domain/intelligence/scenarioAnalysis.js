'use strict';

const { DEFAULT_WEIGHTS } = require('./suitabilityScoring');
const { allocateTeamWorkflow } = require('./allocationEngine');

const SCENARIO_PRESETS = {
  balanced: {
    id: 'balanced',
    label: 'Balanced Allocation',
    description: 'Balances technical expertise, safety experience, workload capacity, and deadline risk.',
    weights: { ...DEFAULT_WEIGHTS },
  },
  expertise_first: {
    id: 'expertise_first',
    label: 'Expertise-First',
    description: 'Prioritises technical domain match, similar historical work, and safety experience.',
    weights: {
      technicalExpertise: 35,
      similarExperience: 25,
      safetyExperience: 20,
      projectFamiliarity: 8,
      workloadCapacity: 4,
      availabilityDeadline: 3,
      collaborationSuitability: 2,
      deliveryReliability: 3,
    },
  },
  deadline_first: {
    id: 'deadline_first',
    label: 'Deadline-First',
    description: 'Prioritises immediate capacity and deadline availability to minimise scheduling bottlenecks.',
    weights: {
      technicalExpertise: 12,
      similarExperience: 10,
      safetyExperience: 10,
      projectFamiliarity: 5,
      workloadCapacity: 30,
      availabilityDeadline: 28,
      collaborationSuitability: 2,
      deliveryReliability: 3,
    },
  },
};

/**
 * Runs counterfactual allocation comparisons across Balanced, Expertise-first,
 * and Deadline-first strategies and explains exactly why allocations differ.
 */
function compareAllocationScenarios({
  tasks = [],
  profiles = [],
  finding = {},
  graph = null,
  balancedWeights = DEFAULT_WEIGHTS,
  nowMs = Date.now(),
} = {}) {
  const balanced = allocateTeamWorkflow({
    tasks,
    profiles,
    finding,
    graph,
    weights: balancedWeights,
    strategyName: SCENARIO_PRESETS.balanced.label,
    nowMs,
  });

  const expertise_first = allocateTeamWorkflow({
    tasks,
    profiles,
    finding,
    graph,
    weights: SCENARIO_PRESETS.expertise_first.weights,
    strategyName: SCENARIO_PRESETS.expertise_first.label,
    nowMs,
  });

  const deadline_first = allocateTeamWorkflow({
    tasks,
    profiles,
    finding,
    graph,
    weights: SCENARIO_PRESETS.deadline_first.weights,
    strategyName: SCENARIO_PRESETS.deadline_first.label,
    nowMs,
  });

  const diffFrom = (alt) => {
    const diffs = [];
    for (let i = 0; i < balanced.assignments.length; i += 1) {
      const b = balanced.assignments[i];
      const a = alt.assignments[i];
      if (!b || !a) continue;
      if (b.assigneeAccountId !== a.assigneeAccountId) {
        diffs.push({
          taskId: b.taskId,
          taskTitle: b.title,
          balancedAssignee: b.assigneeDisplayName,
          alternativeAssignee: a.assigneeDisplayName,
          reason: `${alt.strategyName} selected ${a.assigneeDisplayName} (${a.suitabilityScore}/100) over ${b.assigneeDisplayName} (${b.suitabilityScore}/100).`,
        });
      }
    }
    return diffs;
  };

  return {
    scenarios: {
      balanced,
      expertise_first,
      deadline_first,
    },
    comparisonSummary: {
      expertiseDiffs: diffFrom(expertise_first),
      deadlineDiffs: diffFrom(deadline_first),
      note: 'Completion times are deterministic planning estimates based on Jira remaining estimates and task dependencies, not guaranteed delivery dates.',
    },
  };
}

module.exports = {
  SCENARIO_PRESETS,
  compareAllocationScenarios,
};
