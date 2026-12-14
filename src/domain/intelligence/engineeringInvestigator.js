'use strict';

const { LEVEL_NAMES, REGISTRY_VERSION } = require('../model');
const { buildCapabilityProfiles, extractTaskRequirements } = require('./capabilityGraph');
const { DEFAULT_WEIGHTS, WEIGHTING_PROFILES, normaliseWeights, rankCandidates } = require('./suitabilityScoring');
const { compareAllocationScenarios } = require('./scenarioAnalysis');
const { evaluateOutcomeFeedback, proposeWeightAdjustment } = require('./outcomeFeedback');

function defaultTasksForFinding(finding, graph) {
  const key = finding.key;
  const node = graph && graph.nodes ? graph.nodes.get(key) : null;
  const asil = finding.asil || (node && node.asil) || 'QM';
  const needsIndep = asil === 'C' || asil === 'D';
  const levelName = node ? LEVEL_NAMES[node.level] : 'Implementation';

  const tasks = [
    {
      id: `WF-${key}-1`,
      title: `[${finding.ruleId}] Remediate ${key}: ${finding.fix || finding.message}`.slice(0, 120),
      description: finding.message,
      findingKey: key,
      asil,
      targetLevelName: levelName,
      taskType: 'REMEDIATION',
      requiresIndependence: false,
      estimatedEffortHours: 4,
      priority: finding.severity === 'blocker' ? 'High' : 'Medium',
      dependencies: [],
      executionPhase: 1,
    },
    {
      id: `WF-${key}-2`,
      title: `Verify remediation for ${key} (ASIL ${asil})`,
      description: `Execute verification / regression test for ${key}.`,
      findingKey: key,
      asil,
      targetLevelName: 'Verification',
      taskType: 'VERIFICATION',
      requiresIndependence: needsIndep,
      estimatedEffortHours: 3,
      priority: finding.severity === 'blocker' ? 'High' : 'Medium',
      dependencies: [`WF-${key}-1`],
      executionPhase: 2,
    },
  ];

  if (needsIndep) {
    tasks.push({
      id: `WF-${key}-3`,
      title: `Independent ASIL ${asil} safety review for ${key}`,
      description: `Perform independent confirmation review for ${key} per ISO 26262-8.`,
      findingKey: key,
      asil,
      targetLevelName: 'Safety Goal',
      taskType: 'REVIEW',
      requiresIndependence: true,
      estimatedEffortHours: 2,
      priority: 'High',
      dependencies: [`WF-${key}-2`],
      executionPhase: 3,
    });
  }

  return tasks;
}

/**
 * Orchestrates the full Evidence-Weighted Engineering Intelligence Engine
 * for a finding: capability profiles, Stage A/B ranking, independent reviewer
 * ranking, counterfactual scenarios, and outcome feedback.
 * @param {any} [params]
 */
function buildEngineeringIntelligence({
  finding = {},
  graph = null,
  projectIssues = [],
  assignableUsers = [],
  teamMembershipsByAccountId = {},
  weightingProfileId = 'balanced',
  customWeights = null,
  decisionHistory = [],
  tasks = null,
  nowMs = Date.now(),
} = {}) {
  const profileDef = WEIGHTING_PROFILES[weightingProfileId] || WEIGHTING_PROFILES.balanced;
  const activeWeights = normaliseWeights(customWeights || profileDef.weights || DEFAULT_WEIGHTS);

  const profiles = buildCapabilityProfiles(projectIssues, assignableUsers, teamMembershipsByAccountId, nowMs);
  const workTasks = Array.isArray(tasks) && tasks.length > 0 ? tasks : defaultTasksForFinding(finding, graph);

  const primaryReq = extractTaskRequirements({ task: workTasks[0], finding, graph });
  const candidateRanking = rankCandidates(profiles, primaryReq, activeWeights, { nowMs });

  const reviewReq = {
    ...primaryReq,
    taskType: 'REVIEW',
    requiresIndependence: primaryReq.targetAsil === 'C' || primaryReq.targetAsil === 'D',
  };
  const reviewerRanking = rankCandidates(profiles, reviewReq, activeWeights, { nowMs });

  const scenarioComparison = compareAllocationScenarios({
    tasks: workTasks,
    profiles,
    finding,
    graph,
    balancedWeights: activeWeights,
    nowMs,
  });

  const outcomeSummary = evaluateOutcomeFeedback(decisionHistory, projectIssues);
  const weightCalibrationProposal = proposeWeightAdjustment(outcomeSummary, activeWeights);

  const activeIssuesCount = profiles.reduce((s, p) => s + p.activeIssues.length, 0);
  const estimatedActiveCount = profiles.reduce(
    (s, p) => s + p.activeIssues.filter((i) => !i.unestimated).length,
    0,
  );
  const twgAvailableCount = profiles.filter((p) => p.teams && p.teams.available).length;

  return {
    registryVersion: REGISTRY_VERSION,
    deterministicValidation: {
      stageAEnforced: true,
      independenceEnforcedForAsilCD: primaryReq.targetAsil === 'C' || primaryReq.targetAsil === 'D',
      balancedIndependenceCompliant: scenarioComparison.scenarios.balanced.independenceCompliant,
    },
    issueKey: finding.key || '',
    ruleId: finding.ruleId || '',
    asil: primaryReq.targetAsil,
    weightingProfileId: profileDef.id,
    appliedWeights: activeWeights,
    availableProfiles: Object.values(WEIGHTING_PROFILES).map((p) => ({
      id: p.id,
      label: p.label,
      description: p.description,
      weights: p.weights,
    })),
    candidateRanking,
    reviewerRanking,
    scenarioComparison,
    outcomeSummary,
    weightCalibrationProposal,
    dataCoverageSummary: {
      totalProfiles: profiles.length,
      assignableCount: profiles.filter((p) => p.assignable).length,
      projectIssuesAnalyzed: (projectIssues || []).length,
      estimateCoveragePct: activeIssuesCount > 0 ? Math.round((estimatedActiveCount / activeIssuesCount) * 100) : 100,
      teamworkGraphAvailable: twgAvailableCount > 0,
      teamworkGraphProfilesCount: twgAvailableCount,
    },
  };
}

module.exports = {
  buildEngineeringIntelligence,
  defaultTasksForFinding,
};
