import Resolver from '@forge/resolver';
import * as safety from './services/safety';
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
      usedDraft: payload.usedDraft,
    }),
  ),
);

resolver.define(
  'recordReverification',
  wrap(async ({ payload, context }) =>
    safety.recordReverification({
      issueKey: context.extension.issue.key,
      result: payload && payload.result,
      evidence: payload && payload.evidence,
      notes: payload && payload.notes,
      buildId: payload && payload.buildId,
      cloudId: context.cloudId,
    }),
  ),
);

resolver.define(
  'listBaselines',
  wrap(async ({ context }) => safety.listBaselines({ projectKey: context.extension.project.key })),
);

resolver.define(
  'createBaseline',
  wrap(async ({ payload, context }) =>
    safety.createBaseline({ projectKey: context.extension.project.key, fixVersion: payload && payload.fixVersion, label: payload && payload.label }),
  ),
);

resolver.define(
  'getBaseline',
  wrap(async ({ payload, context }) => safety.getBaseline({ projectKey: context.extension.project.key, id: payload && payload.id })),
);

resolver.define(
  'publishBaseline',
  wrap(async ({ payload, context }) =>
    safety.publishBaseline({ projectKey: context.extension.project.key, id: payload && payload.id, spaceId: payload && payload.spaceId }),
  ),
);

resolver.define(
  'getTraceCandidates',
  wrap(async ({ context }) => safety.traceCandidates({ issueKey: context.extension.issue.key })),
);

resolver.define(
  'classifyIssue',
  wrap(async ({ payload, context }) =>
    safety.classifyIssue({
      issueKey: context.extension.issue.key,
      level: payload && payload.level,
      asil: payload && payload.asil,
      traceTo: payload && payload.traceTo,
      decomposed: payload && typeof payload.decomposed === 'boolean' ? payload.decomposed : undefined,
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
        asilDecomposedFrom: impact.decomposedFrom || undefined,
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
        openFindings: impact.gaps.map((g) => `${g.severity.toUpperCase()} ${g.ruleId}: ${g.message} Fix: ${g.fix} [${g.ref}]`),
        verificationSuspect: impact.suspect || undefined,
      }
    : { issue: impact.key, inSafetyScope: false, note: impact.message };

export const analyzeChangeImpactAction = actionWrap(async (payload, context) => {
  const issueKey = payload.issueKey || ctxIssueKey(payload);
  if (!issueKey) throw new UserError('Please tell me which Jira issue to analyse (e.g. AEB-14).');
  const r = await safety.issueAnalysis({ issueKey, cloudId: cloudIdOf(payload, context), viewerAccountId: accountOf(payload, context) });
  return {
    ...compactImpact(r.impact),
    suspectBecause: r.suspectInfo ? `${r.suspectInfo.source.key} changed its ${r.suspectInfo.fields.join(', ')} on ${r.suspectInfo.at.slice(0, 10)} after this test passed` : undefined,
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
    if (items.length) out[level] = items.map((i) => `${i.key}${i.isSelf ? ' (this item)' : ''} [ASIL ${i.asil || 'n/a'}] ${i.summary} — ${i.status}${i.testFailed ? ' — TEST FAILED' : ''}${i.suspect && !i.testFailed ? ' — SUSPECT (upstream changed since it passed)' : ''}`);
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
    findings: gaps.slice(0, 60).map((g) => ({ key: g.key, summary: g.summary, level: g.level, asil: g.asil, severity: g.severity, rule: g.ruleId, problem: g.message, fix: g.fix, isoReference: g.ref })),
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
    verdictReason: r.verdictReason,
    traceabilityHealthScore: r.score,
    howTheScoreIsCalculated: `ASIL-weighted share of safety items without findings (QM 0.5, A 1, B 2, C 3, D 4; items with only major findings count half, items with a blocker count zero) = ${r.scoreBreakdown.weightedCoverage}%, minus ${r.scoreBreakdown.blockerPenalty} (3 per blocker, max 30). The verdict depends only on open findings, never on the score.`,
    blockers: r.blockers,
    majors: r.majors,
    verificationCoverage: `${r.verificationCoverage}% of ${r.requirementCount} safety requirements have a passed test`,
    tests: r.tests,
    asilDistribution: r.asilDistribution,
    safetyGoals: r.matrix.map((m) => `${m.key} [ASIL ${m.asil || '?'}] ${m.summary}: ${m.coverage}% verified, ${m.failedTests} failed tests, ${m.suspectTests} suspect tests`),
    topBlockers: r.gaps.filter((g) => g.severity === 'blocker').slice(0, 15).map((g) => `${g.key} ${g.ruleId}: ${g.message} [${g.ref}]`),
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

/**
 * The agent drafts; people decide. This action stores a draft rationale for
 * the human signer and deliberately has no decision input.
 */
export const draftImpactAnalysisAction = actionWrap(async (payload) => {
  const issueKey = payload.issueKey || ctxIssueKey(payload);
  if (!issueKey) throw new UserError('Which issue is the impact analysis draft for?');
  const r = await safety.saveImpactDraft({ issueKey, draft: payload.draft });
  return {
    savedAsDraft: true,
    issue: r.issueKey,
    highestAsil: r.highestAsil,
    note: 'Draft saved. It is NOT a decision: a person must review and edit it, choose Approved / Approved with conditions / Rejected and sign in the Sign-off tab of the SafetyThread panel. SafetyThread never lets AI approve a safety decision.',
  };
});

/* -------------------------------------------------------------------------- */
/* Trigger: suspect links (avi:jira:updated:issue)                            */
/* -------------------------------------------------------------------------- */

export const onIssueUpdated = async (event) => {
  try {
    const r = await safety.handleIssueUpdated(event);
    if (r.flagged || r.cleared || r.kept) console.log('SafetyThread suspect links', JSON.stringify(r));
    return r;
  } catch (e) {
    // Never throw from a trigger: Jira would retry and could flag twice.
    console.error('SafetyThread trigger error', e);
    return { error: String((e && e.message) || e) };
  }
};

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
