import { kvs } from '@forge/kvs';
import * as jira from './jira';
import * as safety from './safety';
import { getDevelopmentEvidence, getTeams } from './teamworkGraph';
import { RULES_CATALOGUE, REGISTRY_VERSION, findGaps } from '../domain/model';
import { mergeOrgPolicy } from '../domain/safetyRegistry';
import { assessReleaseAssurance } from '../domain/releaseAssurance';
import { buildExplorerGraph } from '../domain/graphExplorer';
import { buildLiveChangeImpact } from '../domain/changeImpact';
import { evaluateEvidenceFreshness, EVIDENCE_STATUS } from '../domain/evidenceFreshness';
import { buildStarterGsn, evaluateGsnDynamics, generateGsnProposals } from '../domain/gsn';
import { investigateFinding as runInvestigation, reassessEngineerProposal } from '../domain/investigator';
import { previewQuickFix, checkDuplicateIssue } from '../domain/quickFixes';
import { calculateTeamWorkload, generateWorkflowPlan } from '../domain/workflowOrchestrator';
import { buildEngineeringIntelligence } from '../domain/intelligence/engineeringInvestigator';
import { normaliseWeights } from '../domain/intelligence/suitabilityScoring';
import { recordAllocationDecision } from '../domain/intelligence/outcomeFeedback';

const evidenceKey = (projectKey) => `evidence:${projectKey}`;
const gsnKey = (projectKey) => `gsn:${projectKey}`;
const twinKey = (projectKey) => `twin:${projectKey}`;
const investigationsKey = (projectKey) => `investigations:${projectKey}`;
const actionLogKey = (projectKey) => `action-log:${projectKey}`;
const impactLogKey = (projectKey) => `impact-log:${projectKey}`;
const workflowsKey = (projectKey) => `workflows:${projectKey}`;
const intelWeightsKey = (projectKey) => `intel-weights:${projectKey}`;
const intelDecisionsKey = (projectKey) => `intel-decisions:${projectKey}`;
const safetyPolicyKey = (projectKey) => `safety-policy:${projectKey}`;

async function getSignOffsMap(graph) {
  const keys = [...graph.nodes.keys()];
  const entries = await Promise.all(
    keys.map(async (k) => [k, await safety.getImpactRecords(k).catch(() => [])]),
  );
  return Object.fromEntries(entries);
}

/**
 * Returns the complete workspace bundle for all 7 Cockpit tabs.
 */
export async function getWorkspaceBundle({ projectKey, fixVersion, cloudId, as = 'user' }) {
  const key = jira.normaliseProjectKey(projectKey);
  const [readiness, graph, evidenceHistory, savedGsn, twinScenarios, actionLog, impactHistory, activeWorkflows, investigationHistory, savedPolicy] = await Promise.all([
    safety.projectReadiness({ projectKey: key, fixVersion, as }),
    jira.loadGraph({ projectKey: key, fixVersion: fixVersion || undefined, as }),
    kvs.get(evidenceKey(key)).catch(() => []),
    kvs.get(gsnKey(key)).catch(() => null),
    kvs.get(twinKey(key)).catch(() => []),
    kvs.get(actionLogKey(key)).catch(() => []),
    kvs.get(impactLogKey(key)).catch(() => []),
    kvs.get(workflowsKey(key)).catch(() => []),
    kvs.get(investigationsKey(key)).catch(() => []),
    kvs.get(safetyPolicyKey(key)).catch(() => null),
  ]);

  const signOffsByKey = await getSignOffsMap(graph);
  const freshness = evaluateEvidenceFreshness(graph, evidenceHistory || [], signOffsByKey, {});

  const baseGsn = savedGsn || buildStarterGsn(graph, key);
  const gsn = evaluateGsnDynamics(baseGsn, graph, freshness);
  const gsnProposals = generateGsnProposals(gsn, graph, freshness);

  const explorer = buildExplorerGraph(graph, readiness.gaps, gsn.nodes || []);
  const safetyPolicy = mergeOrgPolicy(savedPolicy);
  const releaseAssurance = assessReleaseAssurance({
    graph,
    readiness,
    freshnessItems: freshness.items,
    gsnDoc: gsn,
    policy: safetyPolicy,
  });

  return {
    readiness,
    releaseAssurance,
    safetyPolicy,
    registryVersion: REGISTRY_VERSION,
    explorer,
    freshness,
    gsn,
    gsnProposals,
    twinScenarios: twinScenarios || [],
    actionLog: actionLog || [],
    impactHistory: impactHistory || [],
    activeWorkflows: activeWorkflows || [],
    investigationHistory: investigationHistory || [],
    rulesCatalogue: RULES_CATALOGUE,
    integrationStatus: {
      jira: { connected: true, note: 'Live Jira Cloud REST API' },
      teamworkGraph: { connected: Boolean(cloudId), note: cloudId ? 'Available via Atlassian Teamwork Graph' : 'Cloud ID unavailable in current context' },
      externalCi: { connected: false, note: 'GitHub/CI webhooks not configured — displaying Jira & Teamwork Graph evidence only' },
    },
  };
}

/**
 * Loads live change-impact analysis for a single issue in the Change Impact tab.
 */
export async function getLiveImpactData({ issueKey, projectKey, cloudId, as = 'user' }) {
  const key = jira.normaliseIssueKey(issueKey);
  const pKey = projectKey ? jira.normaliseProjectKey(projectKey) : key.split('-')[0];
  const [graph, evidenceHistory, savedGsn, changelog] = await Promise.all([
    jira.loadGraph({ projectKey: pKey, extraKeys: [key], as }),
    kvs.get(evidenceKey(pKey)).catch(() => []),
    kvs.get(gsnKey(pKey)).catch(() => null),
    jira.getIssueChangelog(key, { as }),
  ]);

  const signOffsByKey = await getSignOffsMap(graph);
  const freshness = evaluateEvidenceFreshness(graph, evidenceHistory || [], signOffsByKey, {});
  const gsn = savedGsn ? evaluateGsnDynamics(savedGsn, graph, freshness) : null;
  const findings = findGaps(graph);
  const impactData = buildLiveChangeImpact(graph, key, freshness.items, gsn, { changelog, findings });

  const log = (await kvs.get(impactLogKey(pKey)).catch(() => [])) || [];
  log.unshift({
    at: new Date().toISOString(),
    issueKey: key,
    inSafetyScope: impactData.inSafetyScope,
    counts: impactData.counts,
  });
  await kvs.set(impactLogKey(pKey), log.slice(0, 50)).catch(() => {});

  const node = graph.nodes.get(key);
  let devEvidence = null;
  if (cloudId && node && node.id) {
    devEvidence = await getDevelopmentEvidence(cloudId, node.id).catch(() => null);
  }

  return { ...impactData, devEvidence };
}

/**
 * Executes a user-confirmed action from the Change Impact workspace.
 */
export async function executeImpactAction({ projectKey, issueKey, actionType, summary, rationale, as = 'user' }) {
  const pKey = jira.normaliseProjectKey(projectKey);
  const key = jira.normaliseIssueKey(issueKey);

  if (actionType === 'CREATE_FOLLOWUP') {
    const project = await jira.getProject(pKey, { as });
    const types = (project.issueTypes || []).filter((t) => !t.subtask);
    const taskType = types.find((t) => t.name === 'Task') || types[0];
    if (!taskType) throw new jira.UserError(`Project ${pKey} has no usable issue types.`);

    const linkTypes = await jira.getLinkTypes({ as });
    const linkType = (linkTypes.find((l) => l.name === 'Relates') || linkTypes[0] || {}).name;

    const created = await jira.createIssue(
      {
        project: { key: pKey },
        issuetype: { id: taskType.id },
        summary: (summary || `Safety follow-up for ${key}`).slice(0, 240),
        labels: ['fusa-followup'],
      },
      { as },
    );
    if (linkType) await jira.linkIssues(key, created.key, linkType, { as }).catch(() => {});
    return { actionType, createdKey: created.key, message: `Created follow-up task ${created.key} linked to ${key}.` };
  }

  if (actionType === 'REQUEST_TEST_RERUN') {
    await jira.addLabels(key, ['fusa-rerun-requested'], { as });
    const history = (await kvs.get(evidenceKey(pKey)).catch(() => [])) || [];
    history.push({
      at: new Date().toISOString(),
      issueKey: key,
      status: EVIDENCE_STATUS.REASSESSMENT_REQUIRED,
      result: 'PENDING',
      notes: rationale || 'Test re-run requested from Change Impact Engine.',
    });
    await kvs.set(evidenceKey(pKey), history.slice(-200));
    return { actionType, issueKey: key, message: `Requested test re-run on ${key} and flagged evidence for reassessment.` };
  }

  if (actionType === 'FLAG_EVIDENCE') {
    const history = (await kvs.get(evidenceKey(pKey)).catch(() => [])) || [];
    history.push({
      at: new Date().toISOString(),
      issueKey: key,
      status: EVIDENCE_STATUS.REASSESSMENT_REQUIRED,
      result: 'PENDING',
      notes: rationale || 'Evidence flagged for review from Change Impact Engine.',
    });
    await kvs.set(evidenceKey(pKey), history.slice(-200));
    return { actionType, issueKey: key, message: `Flagged evidence for ${key} as Reassessment Required.` };
  }

  throw new jira.UserError(`Unsupported impact action: ${actionType}`);
}

/**
 * Appends an immutable verification/reassessment entry to KVS history.
 */
export async function recordEvidenceEntry({ projectKey, issueKey, result, executionId, buildRef, commitRef, config, notes }) {
  const pKey = jira.normaliseProjectKey(projectKey);
  const key = jira.normaliseIssueKey(issueKey);
  const history = (await kvs.get(evidenceKey(pKey)).catch(() => [])) || [];
  const entry = {
    at: new Date().toISOString(),
    issueKey: key,
    result: String(result || 'PASSED').toUpperCase(),
    status: result === 'REASSESSMENT_REQUIRED' ? EVIDENCE_STATUS.REASSESSMENT_REQUIRED : undefined,
    executionId: executionId || `EXEC-${Date.now()}`,
    buildRef: buildRef || null,
    commitRef: commitRef || null,
    config: config || 'HIL / Manual Log',
    notes: notes || '',
  };
  history.push(entry);
  await kvs.set(evidenceKey(pKey), history.slice(-200));
  return { recorded: true, entry };
}

export async function saveGsn({ projectKey, gsnDoc }) {
  const pKey = jira.normaliseProjectKey(projectKey);
  const doc = { ...gsnDoc, projectKey: pKey, updatedAt: new Date().toISOString() };
  await kvs.set(gsnKey(pKey), doc);
  return { saved: true, updatedAt: doc.updatedAt };
}

export async function saveTwinScenario({ projectKey, scenario }) {
  const pKey = jira.normaliseProjectKey(projectKey);
  const list = (await kvs.get(twinKey(pKey)).catch(() => [])) || [];
  const entry = { ...scenario, id: scenario.id || `SCEN-${Date.now()}`, savedAt: new Date().toISOString() };
  const next = [entry, ...list.filter((s) => s.id !== entry.id)].slice(0, 25);
  await kvs.set(twinKey(pKey), next);
  return { saved: true, scenarios: next };
}

export async function createTwinVerificationTask({ projectKey, scenarioName, summary, linkedKeys = [], as = 'user' }) {
  const pKey = jira.normaliseProjectKey(projectKey);
  const project = await jira.getProject(pKey, { as });
  const types = (project.issueTypes || []).filter((t) => !t.subtask);
  const taskType = types.find((t) => t.name === 'Task') || types[0];
  if (!taskType) throw new jira.UserError(`Project ${pKey} has no usable issue types.`);

  const linkTypes = await jira.getLinkTypes({ as });
  const linkType = (linkTypes.find((l) => l.name === 'Relates') || linkTypes[0] || {}).name;

  const created = await jira.createIssue(
    {
      project: { key: pKey },
      issuetype: { id: taskType.id },
      summary: (summary || `[SIM-PROPOSED] Verify ${scenarioName}`).slice(0, 240),
      labels: ['fusa-test', 'fusa-sim-proposed'],
    },
    { as },
  );

  if (linkType) {
    for (const k of linkedKeys.slice(0, 5)) {
      await jira.linkIssues(k, created.key, linkType, { as }).catch(() => {});
    }
  }

  return { createdKey: created.key, message: `Created proposed verification task ${created.key} (marked fusa-sim-proposed).` };
}

export async function investigateFinding({ projectKey, issueKey, ruleId, cloudId, as = 'user' }) {
  const pKey = jira.normaliseProjectKey(projectKey);
  const key = jira.normaliseIssueKey(issueKey);
  const [graph, evidenceHistory, savedGsn, impactHistory, feedbackHistory] = await Promise.all([
    jira.loadGraph({ projectKey: pKey, extraKeys: [key], as }),
    kvs.get(evidenceKey(pKey)).catch(() => []),
    kvs.get(gsnKey(pKey)).catch(() => null),
    kvs.get(impactLogKey(pKey)).catch(() => []),
    kvs.get(investigationsKey(pKey)).catch(() => []),
  ]);

  const signOffsByKey = await getSignOffsMap(graph);
  const freshness = evaluateEvidenceFreshness(graph, evidenceHistory || [], signOffsByKey, {});
  const gsn = savedGsn ? evaluateGsnDynamics(savedGsn, graph, freshness) : null;
  const allFindings = findGaps(graph);
  const finding =
    allFindings.find((f) => f.key === key && (!ruleId || f.ruleId === ruleId)) ||
    { key, ruleId: ruleId || 'GENERAL', severity: 'major', message: `Manual investigation on ${key}`, fix: 'Review traceability and evidence.' };

  const node = graph.nodes.get(key);
  let devEvidence = null;
  if (cloudId && node && node.id) {
    devEvidence = await getDevelopmentEvidence(cloudId, node.id).catch(() => null);
  }

  const investigation = runInvestigation({
    finding,
    graph,
    evidenceItems: freshness.items,
    gsnDoc: gsn,
    impactHistory: impactHistory || [],
    allFindings,
    devEvidence,
  });

  const history = (feedbackHistory || []).filter((h) => h.issueKey === key && (!ruleId || h.ruleId === ruleId));
  return { investigation, history };
}

export async function submitInvestigationFeedback({
  projectKey,
  issueKey,
  ruleId,
  actionType,
  optionId,
  proposalText,
  additionalEvidence,
  as = 'user',
}) {
  const pKey = jira.normaliseProjectKey(projectKey);
  const key = jira.normaliseIssueKey(issueKey);
  const [me, graph, existingHistory] = await Promise.all([
    jira.getMyself(),
    jira.loadGraph({ projectKey: pKey, extraKeys: [key], as }),
    kvs.get(investigationsKey(pKey)).catch(() => []),
  ]);

  const allFindings = findGaps(graph);
  const finding =
    allFindings.find((f) => f.key === key && (!ruleId || f.ruleId === ruleId)) ||
    { key, ruleId: ruleId || 'GENERAL', severity: 'major', asil: 'QM', message: `Investigation on ${key}` };

  const reassessment = reassessEngineerProposal({
    investigation: null,
    finding,
    actionType,
    proposalText,
    additionalEvidence,
    graph,
  });

  const entry = {
    id: `INV-${Date.now()}`,
    at: new Date().toISOString(),
    by: me.accountId,
    byName: me.displayName,
    issueKey: key,
    ruleId: finding.ruleId,
    actionType,
    optionId: optionId || null,
    proposalText: String(proposalText || '').slice(0, 1500),
    additionalEvidence: String(additionalEvidence || '').slice(0, 500),
    reassessment,
  };

  const next = [entry, ...(existingHistory || [])].slice(0, 100);
  await kvs.set(investigationsKey(pKey), next);
  return { recorded: true, entry, history: next.filter((h) => h.issueKey === key && h.ruleId === finding.ruleId) };
}

export async function previewQuickFixAction({ projectKey, actionType, issueKey, targetKey, ruleId, summary, rationale, as = 'user' }) {
  const pKey = jira.normaliseProjectKey(projectKey);
  const key = jira.normaliseIssueKey(issueKey);
  const graph = await jira.loadGraph({ projectKey: pKey, extraKeys: [key], as });
  return previewQuickFix({ actionType, issueKey: key, targetKey, ruleId, graph, assignee: null, summary, rationale });
}

export async function executeQuickFixAction({ projectKey, actionType, issueKey, targetKey, ruleId, summary, rationale, as = 'user' }) {
  const pKey = jira.normaliseProjectKey(projectKey);
  const key = jira.normaliseIssueKey(issueKey);
  const me = await jira.getMyself();
  let result;

  if (['HAZ-001', 'SG-001', 'SG-002', 'FSR-001', 'TSR-001', 'VER-001', 'ASIL-001'].includes(actionType)) {
    result = await safety.quickFixFinding({ issueKey: key, ruleId: actionType, asil: undefined, as });
  } else if (actionType === 'CREATE_FOLLOWUP' || actionType === 'REQUEST_TEST_RERUN' || actionType === 'FLAG_EVIDENCE') {
    result = await executeImpactAction({ projectKey: pKey, issueKey: key, actionType, summary, rationale, as });
  } else if (actionType === 'ADD_JIRA_LINK' && targetKey) {
    const tKey = jira.normaliseIssueKey(targetKey);
    const linkTypes = await jira.getLinkTypes({ as });
    const linkType = (linkTypes.find((l) => l.name === 'Relates') || linkTypes[0] || {}).name;
    if (!linkType) throw new jira.UserError('No Jira link types configured.');
    await jira.linkIssues(key, tKey, linkType, { as });
    result = { actionType, message: `Linked ${key} -> ${tKey} (${linkType}).` };
  } else {
    const existing = await jira.searchProjectWorkload(pKey, { as });
    const taskSummary = (summary || `[${actionType}] ${key}: ${rationale || 'Safety remediation'}`).slice(0, 240);
    const dup = checkDuplicateIssue(existing, { summary: taskSummary, label: null, linkedKey: key });
    if (dup.isDuplicate) {
      throw new jira.UserError(`Duplicate prevented: ${dup.reason}`);
    }
    const project = await jira.getProject(pKey, { as });
    const types = (project.issueTypes || []).filter((t) => !t.subtask);
    const taskType = types.find((t) => t.name === 'Task') || types[0];
    if (!taskType) throw new jira.UserError(`Project ${pKey} has no usable issue types.`);

    const labels =
      actionType === 'CREATE_SAFETY_GOAL'
        ? ['fusa-safety-goal']
        : actionType === 'CREATE_VERIFICATION_TASK' || actionType === 'CREATE_REGRESSION_TASK'
          ? ['fusa-test']
          : ['fusa-remediation'];

    const created = await jira.createIssue(
      { project: { key: pKey }, issuetype: { id: taskType.id }, summary: taskSummary, labels },
      { as },
    );
    const linkTypes = await jira.getLinkTypes({ as });
    const linkType = (linkTypes.find((l) => l.name === 'Relates') || linkTypes[0] || {}).name;
    if (linkType) await jira.linkIssues(key, created.key, linkType, { as }).catch(() => {});
    result = { actionType, createdKey: created.key, message: `Created ${created.key} and linked to ${key}.` };
  }

  const log = (await kvs.get(actionLogKey(pKey)).catch(() => [])) || [];
  log.unshift({
    at: new Date().toISOString(),
    by: me.displayName,
    issueKey: key,
    ruleId: ruleId || null,
    actionType,
    message: result.message || result.action || 'Executed',
  });
  await kvs.set(actionLogKey(pKey), log.slice(0, 100));
  return result;
}

export async function generateWorkflowProposal({ projectKey, issueKey, ruleId, as = 'user' }) {
  const pKey = jira.normaliseProjectKey(projectKey);
  const key = jira.normaliseIssueKey(issueKey);
  const [graph, projectIssues, assignableUsers, savedWeights, decisionHistory] = await Promise.all([
    jira.loadGraph({ projectKey: pKey, extraKeys: [key], as }),
    jira.searchProjectWorkload(pKey, { as }),
    jira.getProjectAssignableUsers(pKey, { as }),
    kvs.get(intelWeightsKey(pKey)).catch(() => null),
    kvs.get(intelDecisionsKey(pKey)).catch(() => []),
  ]);

  const allFindings = findGaps(graph);
  const finding =
    allFindings.find((f) => f.key === key && (!ruleId || f.ruleId === ruleId)) ||
    { key, ruleId: ruleId || 'GENERAL', severity: 'major', asil: 'QM', message: `Remediation for ${key}`, fix: 'Remediate and verify.' };

  const investigation = runInvestigation({ finding, graph, allFindings });
  const workloadProfiles = calculateTeamWorkload(projectIssues, assignableUsers);
  const plan = generateWorkflowPlan({
    investigation,
    finding,
    graph,
    workloadProfiles,
    existingIssues: projectIssues,
  });

  const teamMembershipsByAccountId = await loadTeamMemberships(assignableUsers);
  const engineeringIntelligence = buildEngineeringIntelligence({
    finding,
    graph,
    projectIssues,
    assignableUsers,
    teamMembershipsByAccountId,
    weightingProfileId: (savedWeights && savedWeights.profileId) || 'balanced',
    customWeights: (savedWeights && savedWeights.customWeights) || null,
    decisionHistory: decisionHistory || [],
    tasks: plan.tasks,
  });

  const balanced = engineeringIntelligence.scenarioComparison && engineeringIntelligence.scenarioComparison.scenarios && engineeringIntelligence.scenarioComparison.scenarios.balanced;
  if (balanced && Array.isArray(balanced.assignments)) {
    const byTaskId = new Map(balanced.assignments.map((a) => [a.taskId, a]));
    plan.tasks = plan.tasks.map((t) => {
      const a = byTaskId.get(t.id);
      if (!a) return t;
      return {
        ...t,
        assigneeAccountId: a.assigneeAccountId || '',
        assigneeDisplayName: a.assigneeDisplayName || 'Unassigned',
        assigneeRecommendation: {
          ...t.assigneeRecommendation,
          suggestedAssignee: a.assigneeAccountId
            ? { accountId: a.assigneeAccountId, displayName: a.assigneeDisplayName, score: a.suitabilityScore, overallocated: (a.currentWorkloadHours || 0) > 32, suitabilityExplanation: a.reason }
            : null,
        },
      };
    });
  }

  return {
    plan,
    workloadProfiles,
    engineeringIntelligence,
    decisionHistory: (decisionHistory || []).filter((d) => !d.issueKey || d.issueKey === key).slice(0, 30),
  };
}

export async function approveWorkflowPlan({ projectKey, plan, as = 'user' }) {
  const pKey = jira.normaliseProjectKey(projectKey);
  const me = await jira.getMyself();
  const [project, linkTypes, existingIssues] = await Promise.all([
    jira.getProject(pKey, { as }),
    jira.getLinkTypes({ as }),
    jira.searchProjectWorkload(pKey, { as }),
  ]);

  const types = (project.issueTypes || []).filter((t) => !t.subtask);
  const taskType = types.find((t) => t.name === 'Task') || types[0];
  if (!taskType) throw new jira.UserError(`Project ${pKey} has no usable issue types.`);
  const linkType = (linkTypes.find((l) => l.name === 'Relates') || linkTypes[0] || {}).name;

  const selectedTasks = (plan.tasks || []).filter((t) => t.selected !== false);
  const createdByPlanId = new Map();
  const created = [];
  const skipped = [];

  for (const t of selectedTasks) {
    const dup = checkDuplicateIssue(existingIssues, { summary: t.title, label: 'fusa-workflow', linkedKey: plan.findingKey });
    if (dup.isDuplicate) {
      skipped.push({ id: t.id, title: t.title, reason: dup.reason });
      continue;
    }

    const fields = {
      project: { key: pKey },
      issuetype: { id: taskType.id },
      summary: String(t.title).slice(0, 240),
      labels: ['fusa-workflow', ...(t.taskType === 'VERIFICATION' ? ['fusa-test'] : [])],
    };
    if (t.assigneeAccountId) fields.assignee = { accountId: t.assigneeAccountId };

    const issue = await jira.createIssue(fields, { as });
    createdByPlanId.set(t.id, issue.key);
    created.push({ planTaskId: t.id, key: issue.key, title: t.title, assignee: t.assigneeDisplayName || 'Unassigned' });

    if (linkType) {
      for (const rk of t.relatedIssues || []) {
        await jira.linkIssues(rk, issue.key, linkType, { as }).catch(() => {});
      }
      for (const depId of t.dependencies || []) {
        const depKey = createdByPlanId.get(depId);
        if (depKey) await jira.linkIssues(depKey, issue.key, linkType, { as }).catch(() => {});
      }
    }
  }

  const workflows = (await kvs.get(workflowsKey(pKey)).catch(() => [])) || [];
  const record = {
    planId: plan.planId,
    findingKey: plan.findingKey,
    ruleId: plan.ruleId,
    approvedAt: new Date().toISOString(),
    approvedBy: me.displayName,
    created,
    skipped,
  };
  workflows.unshift(record);
  await kvs.set(workflowsKey(pKey), workflows.slice(0, 50));

  return { approved: true, created, skipped, record };
}

async function loadTeamMemberships(assignableUsers = []) {
  const out = {};
  const list = (assignableUsers || []).filter((u) => u && u.accountId).slice(0, 15);
  if (list.length === 0) return out;
  const first = await getTeams(list[0].accountId).catch(() => ({ available: false, teams: [] }));
  out[list[0].accountId] = first;
  if (!first.available) {
    for (let i = 1; i < list.length; i += 1) {
      out[list[i].accountId] = { available: false, teams: [] };
    }
    return out;
  }
  await Promise.all(
    list.slice(1).map(async (u) => {
      out[u.accountId] = await getTeams(u.accountId).catch(() => ({ available: false, teams: [] }));
    }),
  );
  return out;
}

export async function getEngineeringIntelligence({
  projectKey,
  issueKey,
  ruleId,
  profileId,
  customWeights,
  as = 'user',
}) {
  const pKey = jira.normaliseProjectKey(projectKey);
  const key = jira.normaliseIssueKey(issueKey);
  const [graph, projectIssues, assignableUsers, savedWeights, decisionHistory] = await Promise.all([
    jira.loadGraph({ projectKey: pKey, extraKeys: [key], as }),
    jira.searchProjectWorkload(pKey, { as }),
    jira.getProjectAssignableUsers(pKey, { as }),
    kvs.get(intelWeightsKey(pKey)).catch(() => null),
    kvs.get(intelDecisionsKey(pKey)).catch(() => []),
  ]);

  const allFindings = findGaps(graph);
  const finding =
    allFindings.find((f) => f.key === key && (!ruleId || f.ruleId === ruleId)) ||
    { key, ruleId: ruleId || 'GENERAL', severity: 'major', asil: 'QM', message: `Engineering intelligence for ${key}`, fix: 'Remediate and verify.' };

  const teamMembershipsByAccountId = await loadTeamMemberships(assignableUsers);
  const activeProfileId = profileId || (savedWeights && savedWeights.profileId) || 'balanced';
  const activeCustomWeights = customWeights !== undefined ? customWeights : (savedWeights && savedWeights.customWeights) || null;

  const intelligence = buildEngineeringIntelligence({
    finding,
    graph,
    projectIssues,
    assignableUsers,
    teamMembershipsByAccountId,
    weightingProfileId: activeProfileId,
    customWeights: activeCustomWeights,
    decisionHistory: decisionHistory || [],
  });

  return {
    intelligence,
    weightingConfig: {
      profileId: activeProfileId,
      customWeights: activeCustomWeights,
    },
    decisionHistory: (decisionHistory || []).filter((d) => !d.issueKey || d.issueKey === key).slice(0, 30),
  };
}

export async function saveWeightingProfile({ projectKey, profileId, customWeights }) {
  const pKey = jira.normaliseProjectKey(projectKey);
  const doc = {
    profileId: profileId || 'balanced',
    customWeights: customWeights ? normaliseWeights(customWeights) : null,
    updatedAt: new Date().toISOString(),
  };
  await kvs.set(intelWeightsKey(pKey), doc);
  return { saved: true, weightingConfig: doc };
}

export async function recordIntelligenceDecision({
  projectKey,
  issueKey,
  ruleId,
  taskId,
  action,
  recommendedAccountId,
  chosenAccountId,
  collaboratorAccountIds,
  reason,
  profileId,
  weightsSnapshot,
}) {
  const pKey = jira.normaliseProjectKey(projectKey);
  const key = issueKey ? jira.normaliseIssueKey(issueKey) : '';
  const [me, existing] = await Promise.all([
    jira.getMyself(),
    kvs.get(intelDecisionsKey(pKey)).catch(() => []),
  ]);
  const updated = recordAllocationDecision(existing || [], {
    byAccountId: me.accountId,
    byName: me.displayName,
    issueKey: key,
    ruleId: ruleId || '',
    taskId: taskId || null,
    action: action || 'ACCEPT',
    recommendedAccountId: recommendedAccountId || null,
    chosenAccountId: chosenAccountId || null,
    collaboratorAccountIds: collaboratorAccountIds || [],
    reason: reason || '',
    profileId: profileId || 'balanced',
    weightsSnapshot: weightsSnapshot || null,
  });
  await kvs.set(intelDecisionsKey(pKey), updated);
  return {
    recorded: true,
    decisionHistory: updated.filter((d) => !d.issueKey || d.issueKey === key).slice(0, 30),
  };
}

export async function saveSafetyPolicy({ projectKey, policy, as = 'user' }) {
  const pKey = jira.normaliseProjectKey(projectKey);
  const me = await jira.getMyself();
  const existing = await kvs.get(safetyPolicyKey(pKey)).catch(() => null);
  const nextVersion = ((existing && existing.policyVersion) || 1) + 1;
  const merged = mergeOrgPolicy({
    ...(policy || {}),
    policyVersion: nextVersion,
    updatedAt: new Date().toISOString(),
    updatedBy: me.displayName,
  });
  await kvs.set(safetyPolicyKey(pKey), merged);
  return { saved: true, safetyPolicy: merged };
}
