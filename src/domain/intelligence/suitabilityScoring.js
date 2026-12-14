'use strict';

const { ASIL_RANK } = require('../model');
const { analyzeWorkload } = require('./workloadAnalysis');
const { evaluateEligibility } = require('./eligibility');

const DEFAULT_WEIGHTS = {
  technicalExpertise: 25,
  similarExperience: 20,
  safetyExperience: 15,
  projectFamiliarity: 10,
  workloadCapacity: 10,
  availabilityDeadline: 10,
  collaborationSuitability: 5,
  deliveryReliability: 5,
};

const WEIGHTING_PROFILES = {
  balanced: {
    id: 'balanced',
    label: 'Balanced (Default)',
    description: 'Standard ISO 26262 weighting across expertise, safety experience, capacity, and delivery.',
    weights: { ...DEFAULT_WEIGHTS },
  },
  asil_d_verification: {
    id: 'asil_d_verification',
    label: 'ASIL D Verification',
    description: 'Prioritises functional safety / ASIL experience and technical verification expertise.',
    weights: {
      technicalExpertise: 20,
      similarExperience: 15,
      safetyExperience: 30,
      projectFamiliarity: 10,
      workloadCapacity: 10,
      availabilityDeadline: 5,
      collaborationSuitability: 5,
      deliveryReliability: 5,
    },
  },
  software_implementation: {
    id: 'software_implementation',
    label: 'Software Implementation',
    description: 'Prioritises technical domain match and similar implementation history.',
    weights: {
      technicalExpertise: 35,
      similarExperience: 25,
      safetyExperience: 10,
      projectFamiliarity: 10,
      workloadCapacity: 10,
      availabilityDeadline: 5,
      collaborationSuitability: 3,
      deliveryReliability: 2,
    },
  },
  urgent_release_blocker: {
    id: 'urgent_release_blocker',
    label: 'Urgent Release Blocker',
    description: 'Prioritises immediate capacity and deadline availability to unblock release.',
    weights: {
      technicalExpertise: 15,
      similarExperience: 10,
      safetyExperience: 10,
      projectFamiliarity: 5,
      workloadCapacity: 25,
      availabilityDeadline: 25,
      collaborationSuitability: 5,
      deliveryReliability: 5,
    },
  },
  cross_subsystem: {
    id: 'cross_subsystem',
    label: 'Cross-Subsystem Issue',
    description: 'Prioritises subsystem familiarity and cross-team collaboration history.',
    weights: {
      technicalExpertise: 20,
      similarExperience: 15,
      safetyExperience: 10,
      projectFamiliarity: 20,
      workloadCapacity: 10,
      availabilityDeadline: 5,
      collaborationSuitability: 15,
      deliveryReliability: 5,
    },
  },
};

/** @returns {typeof DEFAULT_WEIGHTS} */
function normaliseWeights(raw = {}) {
  const keys = Object.keys(DEFAULT_WEIGHTS);
  const cleaned = {};
  let sum = 0;
  for (const k of keys) {
    const v = Number(raw[k]);
    const val = Number.isFinite(v) && v > 0 ? v : 0;
    cleaned[k] = val;
    sum += val;
  }
  if (sum <= 0) return { ...DEFAULT_WEIGHTS };
  const out = {};
  let running = 0;
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    if (i === keys.length - 1) {
      out[k] = Math.max(0, Math.round((100 - running) * 100) / 100);
    } else {
      out[k] = Math.round((cleaned[k] / sum) * 10000) / 100;
      running += out[k];
    }
  }
  return /** @type {typeof DEFAULT_WEIGHTS} */ (out);
}

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Deterministic Stage B multi-factor weighted suitability scoring.
 * Missing evidence is excluded from applicableWeights rather than scored as 0 or 100.
 */
function scoreCandidate(profile, taskContext = {}, weights = DEFAULT_WEIGHTS, options = {}) {
  const w = normaliseWeights(weights);
  const workload = analyzeWorkload(profile, {
    nowMs: options.nowMs,
    taskEstimatedHours: taskContext.estimatedEffortHours || 4,
    taskDeadlineIso: taskContext.deadlineIso || null,
    weeklyCapacityHours: options.weeklyCapacityHours || 32,
  });

  const factors = [];

  // 1. Technical expertise match (domain tokens & components, orthogonal to lifecycle level)
  const reqTokens = taskContext.requiredTokens || [];
  if (profile.completedIssues.length > 0 && reqTokens.length > 0) {
    const matched = [];
    const evKeys = new Set();
    let latest = null;
    for (const tok of reqTokens) {
      const hit = profile.technicalDomains[tok];
      if (hit && hit.count > 0) {
        matched.push(`${tok} (${hit.count})`);
        for (const k of hit.evidenceKeys) evKeys.add(k);
        if (hit.latestDate && (!latest || hit.latestDate > latest)) latest = hit.latestDate;
      }
    }
    const ratio = matched.length / reqTokens.length;
    const score = Math.min(100, Math.round(ratio * 85 + Math.min(15, evKeys.size * 5)));
    factors.push({
      key: 'technicalExpertise',
      label: 'Technical expertise match',
      score,
      weight: w.technicalExpertise,
      applicable: true,
      evidenceKeys: [...evKeys],
      latestEvidenceDate: latest,
      explanation: matched.length > 0
        ? `Matched ${matched.length}/${reqTokens.length} technical domain(s): ${matched.slice(0, 4).join(', ')}.`
        : `Completed ${profile.completedIssues.length} issue(s), but none matched tokens (${reqTokens.slice(0, 4).join(', ')}).`,
    });
  } else {
    factors.push({
      key: 'technicalExpertise',
      label: 'Technical expertise match',
      score: null,
      weight: w.technicalExpertise,
      applicable: false,
      evidenceKeys: [],
      latestEvidenceDate: null,
      explanation: 'Insufficient completed technical domain evidence.',
    });
  }

  // 2. Similar historical task experience (strictly lifecycle level + issue type)
  if (profile.completedIssues.length > 0) {
    const targetLevel = taskContext.targetLevelName || 'Implementation';
    const targetType = taskContext.issueType || 'Task';
    const levelMatches = profile.completedIssues.filter((i) => i.levelName === targetLevel);
    const typeMatches = profile.completedIssues.filter((i) => i.issueType === targetType);
    const evKeys = [...new Set([...levelMatches, ...typeMatches].map((i) => i.key))];
    const latest = levelMatches.concat(typeMatches).reduce((acc, i) => (i.updated && (!acc || i.updated > acc) ? i.updated : acc), null);
    const score = Math.min(100, Math.round(Math.min(70, levelMatches.length * 25) + Math.min(30, typeMatches.length * 10)));
    factors.push({
      key: 'similarExperience',
      label: 'Similar historical task experience',
      score,
      weight: w.similarExperience,
      applicable: true,
      evidenceKeys: evKeys,
      latestEvidenceDate: latest,
      explanation: `Completed ${levelMatches.length} ${targetLevel} item(s) and ${typeMatches.length} ${targetType} item(s).`,
    });
  } else {
    factors.push({
      key: 'similarExperience',
      label: 'Similar historical task experience',
      score: null,
      weight: w.similarExperience,
      applicable: false,
      evidenceKeys: [],
      latestEvidenceDate: null,
      explanation: 'No completed Jira tasks on record.',
    });
  }

  // 3. Functional safety / ASIL experience
  if (profile.completedIssues.length > 0) {
    const targetRank = ASIL_RANK[taskContext.targetAsil || 'QM'] || 0;
    const candRank = profile.safetyExperience.highestAsil ? (ASIL_RANK[profile.safetyExperience.highestAsil] || 0) : 0;
    let score = 15;
    if (profile.safetyExperience.totalSafetyCompleted > 0) {
      const rankDiff = candRank - targetRank;
      const rankScore = rankDiff >= 0 ? 75 : Math.max(25, 75 + rankDiff * 18);
      const breadth = Math.min(25, Object.keys(profile.safetyExperience.byLevel).length * 8 + profile.safetyExperience.totalSafetyCompleted * 3);
      score = Math.min(100, Math.round(rankScore + breadth));
    }
    factors.push({
      key: 'safetyExperience',
      label: 'Functional safety / ASIL experience',
      score,
      weight: w.safetyExperience,
      applicable: true,
      evidenceKeys: profile.safetyExperience.evidenceKeys,
      latestEvidenceDate: profile.safetyExperience.latestEvidenceDate,
      explanation: profile.safetyExperience.totalSafetyCompleted > 0
        ? `Completed ${profile.safetyExperience.totalSafetyCompleted} safety item(s); highest ASIL ${profile.safetyExperience.highestAsil || 'QM'}.`
        : 'No completed fusa-* safety items on record.',
    });
  } else {
    factors.push({
      key: 'safetyExperience',
      label: 'Functional safety / ASIL experience',
      score: null,
      weight: w.safetyExperience,
      applicable: false,
      evidenceKeys: [],
      latestEvidenceDate: null,
      explanation: 'No completed safety history available.',
    });
  }

  // 4. Project & subsystem familiarity
  const reqSubs = taskContext.requiredSubsystems || [];
  if (Object.keys(profile.subsystems).length > 0 && reqSubs.length > 0) {
    let hits = 0;
    const evKeys = new Set();
    let latest = null;
    for (const s of reqSubs) {
      const rec = profile.subsystems[s];
      if (rec) {
        hits += rec.count;
        for (const k of rec.evidenceKeys) evKeys.add(k);
        if (rec.latestDate && (!latest || rec.latestDate > latest)) latest = rec.latestDate;
      }
    }
    const score = hits > 0 ? Math.min(100, Math.round(45 + Math.min(55, hits * 15))) : 20;
    factors.push({
      key: 'projectFamiliarity',
      label: 'Project and subsystem familiarity',
      score,
      weight: w.projectFamiliarity,
      applicable: true,
      evidenceKeys: [...evKeys],
      latestEvidenceDate: latest,
      explanation: hits > 0
        ? `${hits} completed item(s) in matching project/subsystem (${reqSubs.join(', ')}).`
        : 'No prior completions in this specific subsystem.',
    });
  } else {
    factors.push({
      key: 'projectFamiliarity',
      label: 'Project and subsystem familiarity',
      score: null,
      weight: w.projectFamiliarity,
      applicable: false,
      evidenceKeys: [],
      latestEvidenceDate: null,
      explanation: 'No subsystem or project completion history.',
    });
  }

  // 5. Current workload and capacity
  factors.push({
    key: 'workloadCapacity',
    label: 'Current workload and capacity',
    score: workload.evidenceAvailable ? workload.capacityScore : null,
    weight: w.workloadCapacity,
    applicable: workload.evidenceAvailable,
    evidenceKeys: profile.activeIssues.map((i) => i.key),
    latestEvidenceDate: null,
    explanation: workload.evidenceAvailable
      ? `${workload.effectiveRemainingHours}h effective remaining (${workload.availableCapacityHours}h capacity free).${workload.dataLimitations.length ? ' ' + workload.dataLimitations[0] : ''}`
      : 'No workload data available.',
  });

  // 6. Availability and deadline compatibility
  factors.push({
    key: 'availabilityDeadline',
    label: 'Availability and deadline compatibility',
    score: workload.evidenceAvailable ? workload.availabilityScore : null,
    weight: w.availabilityDeadline,
    applicable: workload.evidenceAvailable,
    evidenceKeys: profile.activeIssues.filter((i) => i.overdue || i.duedate).map((i) => i.key),
    latestEvidenceDate: null,
    explanation: workload.evidenceAvailable
      ? `${workload.overdueCount} overdue, ${workload.inProgressCount} in-progress, ${workload.highPriorityCount} high-priority task(s).`
      : 'No availability data available.',
  });

  // 7. Collaboration and dependency suitability
  const relatedIds = (taskContext.relatedAccountIds || []).filter((id) => id && id !== profile.accountId);
  if (relatedIds.length > 0 && Object.keys(profile.collaborations).length > 0) {
    let coWork = 0;
    const evKeys = new Set();
    for (const rid of relatedIds) {
      const col = profile.collaborations[rid];
      if (col) {
        coWork += col.count + (col.sharedTeams ? col.sharedTeams.length : 0);
        for (const k of col.evidenceKeys || []) evKeys.add(k);
      }
    }
    const score = coWork > 0 ? Math.min(100, 45 + coWork * 15) : 30;
    factors.push({
      key: 'collaborationSuitability',
      label: 'Collaboration and dependency suitability',
      score,
      weight: w.collaborationSuitability,
      applicable: true,
      evidenceKeys: [...evKeys],
      latestEvidenceDate: null,
      explanation: coWork > 0
        ? `Prior linked-issue or team collaboration (${coWork} touchpoint(s)) with related owners.`
        : 'No prior linked collaboration with upstream/downstream owners.',
    });
  } else {
    factors.push({
      key: 'collaborationSuitability',
      label: 'Collaboration and dependency suitability',
      score: null,
      weight: w.collaborationSuitability,
      applicable: false,
      evidenceKeys: [],
      latestEvidenceDate: null,
      explanation: 'No collaboration graph evidence available for related owners.',
    });
  }

  // 8. Historical delivery reliability (only when duedate or estimate/spent evidence exists)
  const dm = profile.deliveryMetrics;
  if (dm && dm.evidenceAvailable && dm.sampleSize > 0) {
    const onTimeRatio = dm.onTimeCount / dm.sampleSize;
    const accScore = dm.estimateAccuracyAvg !== null ? Math.max(0, 100 - Math.abs(1 - dm.estimateAccuracyAvg) * 60) : 70;
    const score = Math.min(100, Math.round(onTimeRatio * 65 + accScore * 0.35));
    factors.push({
      key: 'deliveryReliability',
      label: 'Historical delivery reliability',
      score,
      weight: w.deliveryReliability,
      applicable: true,
      evidenceKeys: dm.evidenceKeys,
      latestEvidenceDate: dm.latestEvidenceDate,
      explanation: `${dm.onTimeCount}/${dm.sampleSize} completed on time${dm.estimateAccuracyAvg !== null ? `, estimate accuracy ${dm.estimateAccuracyAvg}x` : ''}.`,
    });
  } else {
    factors.push({
      key: 'deliveryReliability',
      label: 'Historical delivery reliability',
      score: null,
      weight: w.deliveryReliability,
      applicable: false,
      evidenceKeys: [],
      latestEvidenceDate: null,
      explanation: 'No due-date or time-tracking delivery history in Jira (excluded from denominator).',
    });
  }

  // Formula: Suitability = Σ(Score * Weight) / Σ(Applicable Weights)
  let weightedSum = 0;
  let applicableWeight = 0;
  let totalConfiguredWeight = 0;
  const uniqueEvidenceKeys = new Set();
  const missingEvidence = [];

  for (const f of factors) {
    totalConfiguredWeight += f.weight;
    if (f.applicable && typeof f.score === 'number') {
      weightedSum += f.score * f.weight;
      applicableWeight += f.weight;
      f.contribution = round2((f.score * f.weight) / 100);
      for (const k of f.evidenceKeys) uniqueEvidenceKeys.add(k);
    } else {
      f.contribution = 0;
      missingEvidence.push(f.label);
    }
  }

  const suitabilityScore = applicableWeight > 0 ? round2(weightedSum / applicableWeight) : 0;
  const evidenceCoverage = totalConfiguredWeight > 0 ? round2(applicableWeight / totalConfiguredWeight) : 0;

  // Separate Confidence calculation
  const nowMs = options.nowMs || Date.now();
  let recencyScore = 0;
  if (profile.latestEvidenceDate) {
    const ageDays = Math.max(0, (nowMs - Date.parse(profile.latestEvidenceDate)) / 86400000);
    recencyScore = ageDays <= 30 ? 100 : ageDays <= 90 ? 75 : ageDays <= 180 ? 50 : 25;
  }
  const volumeScore = Math.min(100, Math.round((uniqueEvidenceKeys.size / 6) * 100));
  const confidenceScore = Math.round(evidenceCoverage * 50 + volumeScore * 0.3 + recencyScore * 0.2);
  const confidenceLevel = confidenceScore >= 70 ? 'HIGH' : confidenceScore >= 40 ? 'MODERATE' : 'LOW';

  const topReasons = factors
    .filter((f) => f.applicable)
    .sort((a, b) => b.contribution - a.contribution)
    .slice(0, 3)
    .map((f) => `${f.label}: ${f.score}/100`);

  return {
    accountId: profile.accountId,
    displayName: profile.displayName,
    suitabilityScore,
    confidenceScore,
    confidenceLevel,
    evidenceCoverage,
    applicableWeight: round2(applicableWeight),
    totalConfiguredWeight: round2(totalConfiguredWeight),
    factors,
    workload,
    summaryReasons: topReasons,
    missingEvidence,
    supportingIssueCount: uniqueEvidenceKeys.size,
  };
}

/**
 * Two-stage candidate ranking:
 * Stage A: Hard eligibility filtering.
 * Stage B: Multi-factor weighted ranking of eligible candidates only.
 */
function rankCandidates(profiles = [], taskContext = {}, weights = DEFAULT_WEIGHTS, options = {}) {
  const eligibleRanked = [];
  const ineligible = [];

  for (const profile of profiles || []) {
    const elig = evaluateEligibility(profile, taskContext, profiles);
    if (!elig.eligible) {
      ineligible.push({
        accountId: profile.accountId,
        displayName: profile.displayName,
        disqualifications: elig.disqualifications,
        checks: elig.checks,
      });
      continue;
    }
    const scored = scoreCandidate(profile, taskContext, weights, options);
    scored.eligibility = elig;
    eligibleRanked.push(scored);
  }

  eligibleRanked.sort((a, b) => {
    if (b.suitabilityScore !== a.suitabilityScore) return b.suitabilityScore - a.suitabilityScore;
    if (b.confidenceScore !== a.confidenceScore) return b.confidenceScore - a.confidenceScore;
    return b.workload.availableCapacityHours - a.workload.availableCapacityHours;
  });

  const insufficientData = eligibleRanked.length === 0;
  const explanation = insufficientData
    ? 'No eligible engineer satisfies all mandatory safety and permission constraints.'
    : `Ranked ${eligibleRanked.length} eligible engineer(s) (${ineligible.length} filtered by Stage A constraints).`;

  return {
    eligibleRanked,
    ineligible,
    appliedWeights: normaliseWeights(weights),
    insufficientData,
    explanation,
  };
}

module.exports = {
  DEFAULT_WEIGHTS,
  WEIGHTING_PROFILES,
  normaliseWeights,
  scoreCandidate,
  rankCandidates,
};
