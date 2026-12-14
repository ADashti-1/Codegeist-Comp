'use strict';

const { LEVEL_NAMES, levelFromLabels } = require('./model');
const { checkDuplicateIssue } = require('./quickFixes');

/**
 * Computes transparent team workload profiles from actual Jira project issues
 * and assignable users. Uses remaining time estimates, overdue dates, priority,
 * and completed history — never just ticket counts.
 */
function calculateTeamWorkload(projectIssues = [], assignableUsers = [], nowMs = Date.now()) {
  const profiles = new Map();

  const ensureProfile = (accountId, displayName) => {
    if (!accountId) return null;
    if (!profiles.has(accountId)) {
      profiles.set(accountId, {
        accountId,
        displayName: displayName || accountId,
        activeTasks: 0,
        inProgressTasks: 0,
        completedTasks: 0,
        completedByLevel: {},
        completedByIssueType: {},
        remainingEffortHours: 0,
        unestimatedActiveCount: 0,
        overdueCount: 0,
        highPriorityCount: 0,
        workloadScore: 0,
        overallocated: false,
        overallocationReasons: [],
      });
    }
    return profiles.get(accountId);
  };

  for (const u of assignableUsers || []) {
    if (u && u.accountId && u.active !== false) {
      ensureProfile(u.accountId, u.displayName);
    }
  }

  for (const issue of projectIssues || []) {
    const f = issue.fields || {};
    const assignee = f.assignee || issue.assignee;
    if (!assignee || !assignee.accountId) continue;

    const p = ensureProfile(assignee.accountId, assignee.displayName);
    const statusCat = (f.status && f.status.statusCategory && f.status.statusCategory.key) || issue.statusCategory || 'new';
    const issueType = (f.issuetype && f.issuetype.name) || issue.issueType || 'Task';
    const labels = (f.labels || issue.labels || []).map((l) => String(l).toLowerCase());
    const level = levelFromLabels(labels);
    const levelName = level !== null ? LEVEL_NAMES[level] : 'Implementation';

    if (statusCat === 'done') {
      p.completedTasks += 1;
      p.completedByLevel[levelName] = (p.completedByLevel[levelName] || 0) + 1;
      p.completedByIssueType[issueType] = (p.completedByIssueType[issueType] || 0) + 1;
      continue;
    }

    p.activeTasks += 1;
    if (statusCat === 'indeterminate') p.inProgressTasks += 1;

    const estSec = typeof f.timeestimate === 'number' ? f.timeestimate : issue.timeEstimateSeconds;
    if (typeof estSec === 'number' && estSec > 0) {
      p.remainingEffortHours += Math.round((estSec / 3600) * 10) / 10;
    } else {
      p.unestimatedActiveCount += 1;
      p.remainingEffortHours += 4; // conservative default when Jira estimate is missing
    }

    const duedate = f.duedate || issue.duedate;
    if (duedate && !Number.isNaN(Date.parse(duedate)) && Date.parse(duedate) < nowMs) {
      p.overdueCount += 1;
    }

    const prio = String((f.priority && f.priority.name) || issue.priority || '').toLowerCase();
    if (prio === 'highest' || prio === 'high' || prio === 'blocker' || prio === 'critical') {
      p.highPriorityCount += 1;
    }
  }

  const list = [...profiles.values()].map((p) => {
    p.remainingEffortHours = Math.round(p.remainingEffortHours * 10) / 10;
    p.workloadScore = Math.round(
      p.remainingEffortHours * 1.5 + p.overdueCount * 12 + p.highPriorityCount * 6 + p.inProgressTasks * 3,
    );
    const reasons = [];
    if (p.remainingEffortHours > 32) reasons.push(`${p.remainingEffortHours}h remaining estimated work (>32h threshold)`);
    if (p.overdueCount >= 2) reasons.push(`${p.overdueCount} overdue task(s)`);
    if (p.activeTasks >= 8) reasons.push(`${p.activeTasks} active tasks`);
    p.overallocated = reasons.length > 0;
    p.overallocationReasons = reasons;
    return p;
  });

  list.sort((a, b) => a.workloadScore - b.workloadScore);
  return list;
}

/**
 * Recommends an assignee and collaborators for a generated task using
 * historical completed work, workload balance, and ISO 26262 independence.
 * Never infers expertise from name or job title.
 */
function recommendAssigneesAndCollaborators({ task, workloadProfiles = [], authorAccountId = null, highestAsil = 'QM' }) {
  const needsIndependence = task.requiresIndependence || ((highestAsil === 'C' || highestAsil === 'D') && task.taskType === 'REVIEW');
  const candidates = (workloadProfiles || []).filter((p) => !(needsIndependence && authorAccountId && p.accountId === authorAccountId));

  if (candidates.length === 0) {
    return {
      insufficientData: true,
      reason: needsIndependence
        ? `No independent assignable engineer found (author ${authorAccountId} excluded for ASIL ${highestAsil}). Please select an assignee manually.`
        : 'No assignable user or workload history available in Jira. Please select an assignee manually.',
      suggestedAssignee: null,
      alternateCandidates: [],
      suggestedCollaborators: [],
    };
  }

  const scored = candidates.map((p) => {
    const levelExp = p.completedByLevel[task.targetLevelName] || 0;
    const typeExp = p.completedByIssueType[task.issueType || 'Task'] || 0;
    const experienceScore = levelExp * 15 + typeExp * 8 + p.completedTasks * 2;
    const loadPenalty = p.workloadScore + (p.overallocated ? 40 : 0);
    const totalScore = experienceScore - loadPenalty;

    const reasons = [];
    if (levelExp > 0) reasons.push(`completed ${levelExp} ${task.targetLevelName} item(s)`);
    else if (p.completedTasks > 0) reasons.push(`completed ${p.completedTasks} project task(s)`);
    else reasons.push('available in project assignable pool');
    reasons.push(`${p.remainingEffortHours}h estimated remaining workload${p.overallocated ? ' (over-allocated)' : ''}`);
    if (needsIndependence && authorAccountId) reasons.push(`independent from author`);

    return {
      accountId: p.accountId,
      displayName: p.displayName,
      score: totalScore,
      overallocated: p.overallocated,
      suitabilityExplanation: `${p.displayName} is recommended because they ${reasons.join(' and ')}.`,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  const collaborators = [];

  if (scored.length > 1) {
    const second = scored[1];
    collaborators.push({
      accountId: second.accountId,
      displayName: second.displayName,
      role: needsIndependence ? 'reviewer' : 'consultant',
      whyHelpful: needsIndependence
        ? `Provides ISO 26262 ASIL ${highestAsil} independent review.`
        : 'Provides peer review and domain continuity.',
      expertiseContributed: task.requiredExpertise,
      workloadPractical: !second.overallocated,
    });
  }

  return {
    insufficientData: false,
    suggestedAssignee: top,
    alternateCandidates: scored.slice(1, 4),
    suggestedCollaborators: collaborators,
  };
}

/**
 * Converts an investigation & finding into an editable, dependency-aware
 * remediation workflow plan.
 */
function generateWorkflowPlan({ investigation, finding, graph, workloadProfiles = [], existingIssues = [] }) {
  const key = finding.key;
  const node = graph && graph.nodes ? graph.nodes.get(key) : null;
  const authorAccountId = node && node.assignee ? node.assignee.accountId : null;
  const asil = finding.asil || (investigation && investigation.severityAndUrgency && investigation.severityAndUrgency.asil) || 'QM';
  const needsIndep = asil === 'C' || asil === 'D';
  const priority = finding.severity === 'blocker' ? 'High' : 'Medium';

  const rawTasks = [
    {
      id: `WF-${key}-1`,
      title: `[${finding.ruleId}] Remediate ${key}: ${finding.fix || finding.message}`.slice(0, 120),
      description: `Source Finding: ${finding.ruleId} on ${key} (ASIL ${asil}). ${investigation ? investigation.problemSummary : finding.message}`,
      sourceFinding: { ruleId: finding.ruleId, key, severity: finding.severity },
      relatedIssues: [key],
      requiredExpertise: `${LEVEL_NAMES[node ? node.level : 4]} engineering`,
      targetLevelName: LEVEL_NAMES[node ? node.level : 4],
      issueType: 'Task',
      taskType: 'REMEDIATION',
      requiresIndependence: false,
      estimatedEffortHours: 4,
      priority,
      dependencies: [],
      executionPhase: 1,
      deliverables: ['Updated Jira traceability link / artifact', 'Technical rationale comment'],
      acceptanceCriteria: [`Rule ${finding.ruleId} no longer triggers on ${key}`],
    },
    {
      id: `WF-${key}-2`,
      title: `Verify remediation for ${key} (ASIL ${asil})`,
      description: `Execute verification / regression test for ${key} and log evidence in SafetyThread.`,
      sourceFinding: { ruleId: finding.ruleId, key, severity: finding.severity },
      relatedIssues: [key],
      requiredExpertise: 'Functional safety verification & HIL/SIL testing',
      targetLevelName: 'Verification',
      issueType: 'Task',
      taskType: 'VERIFICATION',
      requiresIndependence: needsIndep,
      estimatedEffortHours: 3,
      priority,
      dependencies: [`WF-${key}-1`],
      executionPhase: 2,
      deliverables: ['Test execution ID', 'Pass/Fail result & build reference'],
      acceptanceCriteria: ['Linked fusa-test passes without test-failed label'],
    },
  ];

  if (needsIndep) {
    rawTasks.push({
      id: `WF-${key}-3`,
      title: `Independent ASIL ${asil} safety review for ${key}`,
      description: `Perform independent confirmation review for ${key} per ISO 26262-8.`,
      sourceFinding: { ruleId: finding.ruleId, key, severity: finding.severity },
      relatedIssues: [key],
      requiredExpertise: `Independent ISO 26262 ASIL ${asil} Assessor`,
      targetLevelName: 'Safety Goal',
      issueType: 'Task',
      taskType: 'REVIEW',
      requiresIndependence: true,
      estimatedEffortHours: 2,
      priority: 'High',
      dependencies: [`WF-${key}-2`],
      executionPhase: 3,
      deliverables: ['Signed Change Impact / Safety Review record'],
      acceptanceCriteria: ['Independent reviewer (non-author) records APPROVED decision'],
    });
  }

  const tasks = rawTasks.map((t) => {
    const rec = recommendAssigneesAndCollaborators({
      task: t,
      workloadProfiles,
      authorAccountId,
      highestAsil: asil,
    });
    const dup = checkDuplicateIssue(existingIssues, { summary: t.title, label: 'fusa-workflow', linkedKey: key });
    return {
      ...t,
      selected: !dup.isDuplicate,
      assigneeAccountId: rec.suggestedAssignee ? rec.suggestedAssignee.accountId : '',
      assigneeDisplayName: rec.suggestedAssignee ? rec.suggestedAssignee.displayName : 'Unassigned',
      assigneeRecommendation: rec,
      collaborators: rec.suggestedCollaborators,
      isDuplicateRisk: dup.isDuplicate,
      duplicateMatchKey: dup.existingKey,
    };
  });

  return {
    planId: `PLAN-${key}-${finding.ruleId}-${Date.now()}`,
    findingKey: key,
    ruleId: finding.ruleId,
    asil,
    createdAt: new Date().toISOString(),
    tasks,
  };
}

module.exports = {
  calculateTeamWorkload,
  recommendAssigneesAndCollaborators,
  generateWorkflowPlan,
};
