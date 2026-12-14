import Resolver from '@forge/resolver';
import * as safety from './services/safety';
import * as workspace from './services/workspace';
import { UserError } from './services/jira';
import { analyzeImpact, findGaps, threadFor, ASIL_RANK } from './domain/model';
import { loadGraph, normaliseIssueKey, normaliseProjectKey } from './services/jira';
import { getDevelopmentEvidence, getGoals } from './services/teamworkGraph';

/* -------------------------------------------------------------------------- */
/* UI resolvers (issue panel + project page)                                  */
/* -------------------------------------------------------------------------- */

const resolver = new Resolver();

const wrap = (fn) => async (req) => {
  try {
    return { ok: true, data: await fn(req) };
  } catch (e) {
    console.error(e);
    return { ok: false, error: e instanceof UserError ? e.message : `Unexpected error: ${e.message || e}` };
  }
};

resolver.define(
  'getIssueAnalysis',
  wrap(async ({ context }) => {
    const issueKey = context.extension.issue.key;
    return safety.issueAnalysis({ issueKey, cloudId: context.cloudId, viewerAccountId: context.accountId });
  }),
);

resolver.define(
  'recordImpact',
  wrap(async ({ payload, context }) =>
    safety.recordImpactAnalysis({
      issueKey: context.extension.issue.key,
      decision: payload.decision,
      rationale: payload.rationale,
      cloudId: context.cloudId,
    }),
  ),
);

resolver.define(
  'getProjectReadiness',
  wrap(async ({ payload, context }) =>
    safety.projectReadiness({ projectKey: context.extension.project.key, fixVersion: payload && payload.fixVersion }),
  ),
);

resolver.define(
  'seedDemo',
  wrap(async ({ context }) => safety.seedDemo({ projectKey: context.extension.project.key })),
);

resolver.define(
  'removeDemo',
  wrap(async ({ context }) => safety.removeDemo({ projectKey: context.extension.project.key })),
);

resolver.define(
  'quickFixFinding',
  wrap(async ({ payload }) =>
    safety.quickFixFinding({
      issueKey: payload.issueKey,
      ruleId: payload.ruleId,
      asil: payload.asil,
    }),
  ),
);

resolver.define(
  'exportSafetyCase',
  wrap(async ({ payload, context }) =>
    safety.exportSafetyCase({ projectKey: context.extension.project.key, fixVersion: payload && payload.fixVersion }),
  ),
);

resolver.define(
  'getWorkspaceBundle',
  wrap(async ({ payload, context }) =>
    workspace.getWorkspaceBundle({
      projectKey: context.extension.project.key,
      fixVersion: payload && payload.fixVersion,
      cloudId: context.cloudId,
    }),
  ),
);

resolver.define(
  'getLiveImpactData',
  wrap(async ({ payload, context }) =>
    workspace.getLiveImpactData({
      issueKey: payload.issueKey,
      projectKey: context.extension.project.key,
      cloudId: context.cloudId,
    }),
  ),
);

resolver.define(
  'executeImpactAction',
  wrap(async ({ payload, context }) =>
    workspace.executeImpactAction({
      projectKey: context.extension.project.key,
      issueKey: payload.issueKey,
      actionType: payload.actionType,
      summary: payload.summary,
      rationale: payload.rationale,
    }),
  ),
);

resolver.define(
  'recordEvidenceEntry',
  wrap(async ({ payload, context }) =>
    workspace.recordEvidenceEntry({
      projectKey: context.extension.project.key,
      issueKey: payload.issueKey,
      result: payload.result,
      executionId: payload.executionId,
      buildRef: payload.buildRef,
      commitRef: payload.commitRef,
      config: payload.config,
      notes: payload.notes,
    }),
  ),
);

resolver.define(
  'saveGsn',
  wrap(async ({ payload, context }) =>
    workspace.saveGsn({ projectKey: context.extension.project.key, gsnDoc: payload.gsnDoc }),
  ),
);

resolver.define(
  'saveTwinScenario',
  wrap(async ({ payload, context }) =>
    workspace.saveTwinScenario({ projectKey: context.extension.project.key, scenario: payload.scenario }),
  ),
);

resolver.define(
  'createTwinVerificationTask',
  wrap(async ({ payload, context }) =>
    workspace.createTwinVerificationTask({
      projectKey: context.extension.project.key,
      scenarioName: payload.scenarioName,
      summary: payload.summary,
      linkedKeys: payload.linkedKeys,
    }),
  ),
);

resolver.define(
  'investigateFinding',
  wrap(async ({ payload, context }) =>
    workspace.investigateFinding({
      projectKey: context.extension.project.key,
      issueKey: payload.issueKey,
      ruleId: payload.ruleId,
      cloudId: context.cloudId,
    }),
  ),
);

resolver.define(
  'submitInvestigationFeedback',
  wrap(async ({ payload, context }) =>
    workspace.submitInvestigationFeedback({
      projectKey: context.extension.project.key,
      issueKey: payload.issueKey,
      ruleId: payload.ruleId,
      actionType: payload.actionType,
      optionId: payload.optionId,
      proposalText: payload.proposalText,
      additionalEvidence: payload.additionalEvidence,
    }),
  ),
);

resolver.define(
  'previewQuickFixAction',
  wrap(async ({ payload, context }) =>
    workspace.previewQuickFixAction({
      projectKey: context.extension.project.key,
      actionType: payload.actionType,
      issueKey: payload.issueKey,
      targetKey: payload.targetKey,
      ruleId: payload.ruleId,
      summary: payload.summary,
      rationale: payload.rationale,
    }),
  ),
);

resolver.define(
  'executeQuickFixAction',
  wrap(async ({ payload, context }) =>
    workspace.executeQuickFixAction({
      projectKey: context.extension.project.key,
      actionType: payload.actionType,
      issueKey: payload.issueKey,
      targetKey: payload.targetKey,
      ruleId: payload.ruleId,
      summary: payload.summary,
      rationale: payload.rationale,
    }),
  ),
);

resolver.define(
  'generateWorkflowProposal',
  wrap(async ({ payload, context }) =>
    workspace.generateWorkflowProposal({
      projectKey: context.extension.project.key,
      issueKey: payload.issueKey,
      ruleId: payload.ruleId,
    }),
  ),
);

resolver.define(
  'approveWorkflowPlan',
  wrap(async ({ payload, context }) =>
    workspace.approveWorkflowPlan({
      projectKey: context.extension.project.key,
      plan: payload.plan,
    }),
  ),
);

resolver.define(
  'getEngineeringIntelligence',
  wrap(async ({ payload, context }) =>
    workspace.getEngineeringIntelligence({
      projectKey: context.extension.project.key,
      issueKey: payload.issueKey,
      ruleId: payload.ruleId,
      profileId: payload.profileId,
      customWeights: payload.customWeights,
    }),
  ),
);

resolver.define(
  'saveWeightingProfile',
  wrap(async ({ payload, context }) =>
    workspace.saveWeightingProfile({
      projectKey: context.extension.project.key,
      profileId: payload.profileId,
      customWeights: payload.customWeights,
    }),
  ),
);

resolver.define(
  'recordIntelligenceDecision',
  wrap(async ({ payload, context }) =>
    workspace.recordIntelligenceDecision({
      projectKey: context.extension.project.key,
      issueKey: payload.issueKey,
      ruleId: payload.ruleId,
      taskId: payload.taskId,
      action: payload.action,
      recommendedAccountId: payload.recommendedAccountId,
      chosenAccountId: payload.chosenAccountId,
      collaboratorAccountIds: payload.collaboratorAccountIds,
      reason: payload.reason,
      profileId: payload.profileId,
      weightsSnapshot: payload.weightsSnapshot,
    }),
  ),
);

resolver.define(
  'saveSafetyPolicy',
  wrap(async ({ payload, context }) =>
    workspace.saveSafetyPolicy({
      projectKey: context.extension.project.key,
      policy: payload.policy,
    }),
  ),
);

export const resolverHandler = resolver.getDefinitions();

/* -------------------------------------------------------------------------- */
/* Rovo actions (also exposed as MCP tools)                                    */
/* -------------------------------------------------------------------------- */

const ctxIssueKey = (payload) => payload && payload.context && payload.context.jira && payload.context.jira.issueKey;
const ctxProjectKey = (payload) => payload && payload.context && payload.context.jira && payload.context.jira.projectKey;
const cloudIdOf = (payload, context) => (payload && payload.context && payload.context.cloudId) || (context && context.cloudId);
const accountOf = (payload, context) =>
  (context && (context.accountId || (context.principal && context.principal.accountId))) ||
  (payload && payload.context && payload.context.accountId) ||
  null;

/** Action results are consumed by an LLM: return compact, self-describing JSON. */
const actionWrap = (fn) => async (payload, context) => {
  try {
    return await fn(payload || {}, context || {});
  } catch (e) {
    console.error(e);
    return { error: e instanceof UserError ? e.message : `SafetyThread could not complete the request: ${e.message || e}` };
  }
};

const compactImpact = (impact) =>
  impact.inSafetyScope
    ? {
        issue: `${impact.key} ${impact.summary}`,
        lifecycleLevel: impact.level,
        asil: impact.asil,
        asilSource: impact.asilSource,
        highestAsilInThread: impact.highestAsil,
        riskLevel: impact.riskLevel,
        blastRadius: impact.blastRadius,
        hazards: impact.hazards.map((h) => `${h.key} ${h.summary}`),
        safetyGoals: impact.safetyGoals.map((g) => `${g.key} [ASIL ${g.asil || '?'}] ${g.summary}`),
        upstream: impact.upstream.map((u) => `${u.levelShort} ${u.key} ${u.summary}`),
        downstream: impact.downstream.map((d) => `${d.levelShort} ${d.key} ${d.summary} (${d.status})`),
        siblingImplementationsPossiblyAffected: impact.affectedSiblings.map((s) => `${s.key} ${s.summary}`),
        testsToReRun: impact.reverification.map((t) => `${t.key} ${t.summary} — last result ${t.result}`),
        requiredReview: impact.review,
        openFindings: impact.gaps.map((g) => `${g.severity.toUpperCase()} ${g.ruleId}: ${g.message} Fix: ${g.fix}`),
      }
    : { issue: impact.key, inSafetyScope: false, note: impact.message };

export const analyzeChangeImpactAction = actionWrap(async (payload, context) => {
  const issueKey = payload.issueKey || ctxIssueKey(payload);
  if (!issueKey) throw new UserError('Please tell me which Jira issue to analyse (e.g. AEB-14).');
  const r = await safety.issueAnalysis({ issueKey, cloudId: cloudIdOf(payload, context), viewerAccountId: accountOf(payload, context) });
  return {
    ...compactImpact(r.impact),
    impactAnalysisSignOffs: r.records.map((x) => `${x.at.slice(0, 10)} ${x.decision} by ${x.byName || x.by || 'unknown'}`),
    teamworkGraph: r.graphContext,
  };
});

export const getSafetyThreadAction = actionWrap(async (payload) => {
  const issueKey = normaliseIssueKey(payload.issueKey || ctxIssueKey(payload));
  const graph = await loadGraph({ projectKey: issueKey.split('-')[0], extraKeys: [issueKey] });
  const t = threadFor(graph, issueKey);
  if (!t) return { issue: issueKey, inSafetyScope: false, note: `${issueKey} is not linked to any fusa-* labelled safety item.` };
  const out = {};
  for (const [level, items] of Object.entries(t.byLevel)) {
    if (items.length) out[level] = items.map((i) => `${i.key}${i.isSelf ? ' (this item)' : ''} [ASIL ${i.asil || 'n/a'}] ${i.summary} — ${i.status}${i.testFailed ? ' — TEST FAILED' : ''}`);
  }
  return { issue: issueKey, thread: out };
});

export const findTraceabilityGapsAction = actionWrap(async (payload) => {
  const projectKey = normaliseProjectKey(payload.projectKey || ctxProjectKey(payload));
  const graph = await loadGraph({ projectKey });
  let gaps = findGaps(graph);
  const minAsil = payload.minAsil ? String(payload.minAsil).toUpperCase().replace('ASIL', '').replace(/[\s-]/g, '') : null;
  if (minAsil && ASIL_RANK[minAsil] !== undefined) gaps = gaps.filter((g) => (ASIL_RANK[g.asil] || 0) >= ASIL_RANK[minAsil]);
  return {
    projectKey,
    itemsInSafetyScope: graph.nodes.size,
    findingCount: gaps.length,
    findings: gaps.slice(0, 60).map((g) => ({ key: g.key, summary: g.summary, level: g.level, asil: g.asil, severity: g.severity, rule: g.ruleId, problem: g.message, fix: g.fix })),
    truncated: gaps.length > 60,
  };
});

export const assessReleaseReadinessAction = actionWrap(async (payload) => {
  const projectKey = payload.projectKey || ctxProjectKey(payload);
  const r = await safety.projectReadiness({ projectKey, fixVersion: payload.fixVersion });
  return {
    projectKey: r.projectKey,
    fixVersion: r.fixVersion,
    verdict: r.verdict,
    readinessScore: r.score,
    blockers: r.blockers,
    majors: r.majors,
    verificationCoverage: `${r.verificationCoverage}% of ${r.requirementCount} safety requirements have a passed test`,
    tests: r.tests,
    asilDistribution: r.asilDistribution,
    safetyGoals: r.matrix.map((m) => `${m.key} [ASIL ${m.asil || '?'}] ${m.summary}: ${m.coverage}% verified, ${m.failedTests} failed tests`),
    topBlockers: r.gaps.filter((g) => g.severity === 'blocker').slice(0, 15).map((g) => `${g.key} ${g.ruleId}: ${g.message}`),
  };
});

export const getSafetyEvidenceAction = actionWrap(async (payload, context) => {
  const issueKey = normaliseIssueKey(payload.issueKey || ctxIssueKey(payload));
  const graph = await loadGraph({ projectKey: issueKey.split('-')[0], extraKeys: [issueKey] });
  const node = graph.nodes.get(issueKey);
  const issueId = node ? node.id : payload.context && payload.context.jira && payload.context.jira.issueId;
  const cloudId = cloudIdOf(payload, context);
  const [evidence, goals] = await Promise.all([getDevelopmentEvidence(cloudId, issueId), getGoals(cloudId, issueId)]);
  const impact = analyzeImpact(graph, issueKey);
  return { issue: issueKey, asil: impact.inSafetyScope ? impact.highestAsil : null, developmentEvidence: evidence, linkedGoals: goals };
});

export const recordImpactAnalysisAction = actionWrap(async (payload, context) => {
  const issueKey = payload.issueKey || ctxIssueKey(payload);
  if (!issueKey) throw new UserError('Which issue should the impact analysis be recorded on?');
  const r = await safety.recordImpactAnalysis({
    issueKey,
    decision: payload.decision,
    rationale: payload.rationale,
    cloudId: cloudIdOf(payload, context),
  });
  return { recorded: true, issue: r.issueKey, decision: r.record.decision, at: r.record.at, note: 'Saved to the SafetyThread audit trail and posted as a Jira comment.' };
});

export const quickFixFindingAction = actionWrap(async (payload) => {
  const issueKey = payload.issueKey || ctxIssueKey(payload);
  if (!issueKey) throw new UserError('Which issue should be fixed (e.g. AEB-14)?');
  if (!payload.ruleId) throw new UserError('Which finding ruleId should be fixed (e.g. VER-001, ASIL-001, SG-001)?');
  return safety.quickFixFinding({ issueKey, ruleId: String(payload.ruleId).trim().toUpperCase(), asil: payload.asil });
});

export const exportSafetyCaseAction = actionWrap(async (payload) => {
  const projectKey = payload.projectKey || ctxProjectKey(payload);
  if (!projectKey) throw new UserError('Which project key should be exported (e.g. AEB)?');
  return safety.exportSafetyCase({ projectKey, fixVersion: payload.fixVersion });
});

/* -------------------------------------------------------------------------- */
/* Workflow validator: ASIL C/D release gate                                  */
/* -------------------------------------------------------------------------- */

export const safetyGateValidator = async (args) => {
  try {
    const key = args && args.issue && args.issue.key;
    if (!key) return { result: true };
    const r = await safety.gateCheck(key);
    return r.ok ? { result: true } : { result: false, errorMessage: r.message };
  } catch (e) {
    console.error('SafetyThread gate error', e);
    // Fail closed would block teams on an outage; fail open but say so in logs.
    return { result: true };
  }
};

export const onIssueUpdatedTrigger = async (event) => {
  try {
    const key = event && event.issue && event.issue.key;
    if (!key) return;
    await safety.handleIssueUpdated(key);
  } catch (e) {
    console.error('SafetyThread issue-updated trigger error', e);
  }
};
