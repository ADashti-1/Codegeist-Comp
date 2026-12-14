'use strict';

const QUICK_FIX_ACTIONS = Object.freeze({
  CREATE_SAFETY_GOAL: {
    actionType: 'CREATE_SAFETY_GOAL',
    label: 'Create missing safety goal',
    riskTier: 'SAFETY_SIGNIFICANT',
    requiresApproval: true,
  },
  CREATE_VERIFICATION_TASK: {
    actionType: 'CREATE_VERIFICATION_TASK',
    label: 'Create linked verification task',
    riskTier: 'ADMINISTRATIVE',
    requiresApproval: true,
  },
  ADD_JIRA_LINK: {
    actionType: 'ADD_JIRA_LINK',
    label: 'Add missing Jira relationship',
    riskTier: 'ADMINISTRATIVE',
    requiresApproval: true,
  },
  ASSIGN_REVIEW_TASK: {
    actionType: 'ASSIGN_REVIEW_TASK',
    label: 'Assign review task',
    riskTier: 'ADMINISTRATIVE',
    requiresApproval: true,
  },
  REQUEST_MISSING_EVIDENCE: {
    actionType: 'REQUEST_MISSING_EVIDENCE',
    label: 'Request missing evidence',
    riskTier: 'ADMINISTRATIVE',
    requiresApproval: true,
  },
  FLAG_AFFECTED_TESTS: {
    actionType: 'FLAG_AFFECTED_TESTS',
    label: 'Flag potentially affected tests',
    riskTier: 'SAFETY_SIGNIFICANT',
    requiresApproval: true,
  },
  CREATE_REGRESSION_TASK: {
    actionType: 'CREATE_REGRESSION_TASK',
    label: 'Create regression testing task',
    riskTier: 'ADMINISTRATIVE',
    requiresApproval: true,
  },
  REQUEST_INDEPENDENT_REVIEW: {
    actionType: 'REQUEST_INDEPENDENT_REVIEW',
    label: 'Request independent review',
    riskTier: 'SAFETY_SIGNIFICANT',
    requiresApproval: true,
  },
  SCHEDULE_REASSESSMENT: {
    actionType: 'SCHEDULE_REASSESSMENT',
    label: 'Schedule reassessment',
    riskTier: 'ADMINISTRATIVE',
    requiresApproval: true,
  },
  ADD_REMEDIATION_ACTION: {
    actionType: 'ADD_REMEDIATION_ACTION',
    label: 'Add remediation action',
    riskTier: 'ADMINISTRATIVE',
    requiresApproval: true,
  },
});

/**
 * Checks whether an equivalent issue already exists in the project to prevent duplicates.
 */
function checkDuplicateIssue(existingIssues = [], { summary, label, linkedKey }) {
  const normSummary = String(summary || '').trim().toLowerCase();
  for (const issue of existingIssues || []) {
    const s = String((issue.fields && issue.fields.summary) || issue.summary || '').trim().toLowerCase();
    const labels = ((issue.fields && issue.fields.labels) || issue.labels || []).map((l) => String(l).toLowerCase());
    if (normSummary && s === normSummary) {
      return { isDuplicate: true, existingKey: issue.key, reason: `Exact summary match with ${issue.key}.` };
    }
    if (label && linkedKey && labels.includes(String(label).toLowerCase()) && s.includes(String(linkedKey).toLowerCase())) {
      return { isDuplicate: true, existingKey: issue.key, reason: `Existing ${label} issue ${issue.key} already references ${linkedKey}.` };
    }
  }
  return { isDuplicate: false, existingKey: null, reason: null };
}

/**
 * Builds a pre-execution preview for a contextual Quick Fix action.
 * Never auto-certifies compliance or closes safety-critical findings.
 */
function previewQuickFix({ actionType, issueKey, targetKey, ruleId, graph, assignee, summary, rationale }) {
  const spec = QUICK_FIX_ACTIONS[actionType] || {
    actionType: actionType || 'ADD_REMEDIATION_ACTION',
    label: 'Execute remediation action',
    riskTier: 'ADMINISTRATIVE',
    requiresApproval: true,
  };

  const node = graph && graph.nodes ? graph.nodes.get(issueKey) : null;
  const affectedIssues = [issueKey, targetKey].filter(Boolean);
  const relationshipsToCreate = [];
  let whatWillChange = '';

  switch (spec.actionType) {
    case 'CREATE_SAFETY_GOAL':
      whatWillChange = `Create a new fusa-safety-goal Jira issue and link it to Hazard ${issueKey}.`;
      relationshipsToCreate.push(`${issueKey} -> [New Safety Goal]`);
      break;
    case 'CREATE_VERIFICATION_TASK':
      whatWillChange = `Create a new fusa-test Jira issue (${summary || `Verify ${issueKey}`}) and link it to ${issueKey}.`;
      relationshipsToCreate.push(`${issueKey} -> [New Verification Test]`);
      break;
    case 'ADD_JIRA_LINK':
      whatWillChange = `Create a Jira "Relates" link between ${issueKey} and ${targetKey || 'target issue'}.`;
      if (targetKey) relationshipsToCreate.push(`${issueKey} -> ${targetKey}`);
      break;
    case 'FLAG_AFFECTED_TESTS':
      whatWillChange = `Add label fusa-rerun-requested on ${issueKey} and mark linked evidence as REASSESSMENT_REQUIRED.`;
      break;
    case 'REQUEST_INDEPENDENT_REVIEW':
      whatWillChange = `Create an independent safety review task linked to ${issueKey}${assignee ? ` assigned to ${assignee}` : ''}.`;
      relationshipsToCreate.push(`${issueKey} -> [Independent Review Task]`);
      break;
    default:
      whatWillChange = `Execute ${spec.label} on ${issueKey}${rationale ? ` (${rationale})` : ''}.`;
  }

  return {
    actionType: spec.actionType,
    label: spec.label,
    riskTier: spec.riskTier,
    requiresApproval: spec.requiresApproval,
    whatWillChange,
    affectedIssues,
    assignee: assignee || (node && node.assignee && node.assignee.displayName) || 'Unassigned',
    relationshipsToCreate,
    dependencies: node ? [...(graph.parents.get(issueKey) || []), ...(graph.children.get(issueKey) || [])] : [],
    ruleId: ruleId || null,
    complianceGuardrail: 'SafetyThread never automatically certifies compliance, approves safety evidence, or closes safety-critical findings.',
  };
}

module.exports = {
  QUICK_FIX_ACTIONS,
  checkDuplicateIssue,
  previewQuickFix,
};
