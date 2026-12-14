import { kvs } from '@forge/kvs';
import { analyzeImpact, assessReadiness, findStaleItems, threadFor, traceMatrix, LEVELS, REGISTRY_VERSION } from '../domain/model';
import { assessReviewerIndependence } from '../domain/independenceAssurance';
import { DEMO_ITEMS, DEMO_LABEL } from '../domain/demo-data';
import * as jira from './jira';
import { checkIndependence, getGraphContext } from './teamworkGraph';

/**
 * Application services shared by the UI resolvers, Rovo actions, MCP tools and
 * the workflow validator, so every surface gives the same answer.
 */

const recordsKey = (issueKey) => `impact:${issueKey}`;
const MAX_RECORDS = 50;
export const DECISIONS = ['APPROVED', 'APPROVED_WITH_CONDITIONS', 'REJECTED'];

export async function getImpactRecords(issueKey) {
  return (await kvs.get(recordsKey(issueKey))) || [];
}

const projectOf = (issueKey) => issueKey.split('-')[0];

/** Full analysis for one issue: thread + impact + Teamwork Graph context + sign-offs. */
export async function issueAnalysis({ issueKey, cloudId, viewerAccountId, as = 'user', withGraph = true }) {
  const key = jira.normaliseIssueKey(issueKey);
  const graph = await jira.loadGraph({ projectKey: projectOf(key), extraKeys: [key], as });
  const impact = analyzeImpact(graph, key);
  const thread = threadFor(graph, key);
  const records = await getImpactRecords(key);
  let graphContext = null;
  if (withGraph && impact.inSafetyScope) {
    const node = graph.nodes.get(key);
    graphContext = await getGraphContext({
      cloudId,
      issueId: node.id,
      authorAccountId: node.assignee && node.assignee.accountId,
      reviewerAccountId: viewerAccountId,
      highestAsil: impact.highestAsil,
    });
  }
  const node = graph.nodes.get(key);
  const latestRecord = records.length ? records[records.length - 1] : null;
  const staleItems =
    latestRecord && latestRecord.decision !== 'REJECTED' ? findStaleItems(graph, key, latestRecord.at) : [];
  return {
    issueKey: key,
    assignee: node && node.assignee ? node.assignee : null,
    impact,
    thread,
    records,
    latestRecord,
    latestRecordStale: staleItems.length > 0,
    staleItems,
    graphContext,
  };
}

export async function projectReadiness({ projectKey, fixVersion, as = 'user' }) {
  const key = jira.normaliseProjectKey(projectKey);
  const [graph, versions] = await Promise.all([
    jira.loadGraph({ projectKey: key, fixVersion: fixVersion || undefined, as }),
    jira.getProjectVersions(key, { as }).catch(() => []),
  ]);
  const readiness = assessReadiness(graph);
  const hasDemoData = [...graph.nodes.values()].some((n) => (n.labels || []).includes(DEMO_LABEL));
  return {
    projectKey: key,
    fixVersion: fixVersion || null,
    versions,
    hasDemoData,
    ...readiness,
    matrix: traceMatrix(graph),
  };
}

function adfText(text, marks) {
  return marks ? { type: 'text', text, marks } : { type: 'text', text };
}
const para = (...content) => ({ type: 'paragraph', content });
const bullet = (items) => ({
  type: 'bulletList',
  content: items.map((t) => ({ type: 'listItem', content: [para(adfText(t))] })),
});

export function impactCommentAdf(impact, record) {
  const lines = [
    `Decision: ${record.decision.replace(/_/g, ' ')} by ${record.byName || 'reviewer'}`,
    `Highest ASIL in thread: ${impact.highestAsil} (risk ${impact.riskLevel}), blast radius ${impact.blastRadius} items`,
    `Safety goals: ${impact.safetyGoals.map((g) => g.key).join(', ') || 'none'}; hazards: ${impact.hazards.map((h) => h.key).join(', ') || 'none'}`,
    `Re-verification required: ${impact.reverification.map((t) => `${t.key} (${t.result})`).join(', ') || 'none linked'}`,
    `Required review: ${impact.review.independence}`,
  ];
  if (record.rationale) lines.push(`Rationale: ${record.rationale}`);
  if (impact.gaps.length) lines.push(`Open findings at sign-off: ${impact.gaps.map((g) => g.ruleId).join(', ')}`);
  return {
    type: 'doc',
    version: 1,
    content: [
      { type: 'heading', attrs: { level: 3 }, content: [adfText('SafetyThread change impact analysis')] },
      bullet(lines),
      para(adfText('Recorded by SafetyThread (ISO 26262-8 change management record).', [{ type: 'em' }])),
    ],
  };
}

/** Records an impact analysis decision: KVS audit trail + Jira comment + label. */
export async function recordImpactAnalysis({ issueKey, decision, rationale, cloudId = null, as = 'user' }) {
  const key = jira.normaliseIssueKey(issueKey);
  // Identity always comes from the platform, never from the caller/LLM.
  const me = await jira.getMyself();
  const accountId = me.accountId;
  const displayName = me.displayName;
  const d = String(decision || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (!DECISIONS.includes(d)) throw new jira.UserError(`Decision must be one of ${DECISIONS.join(', ')}.`);
  const graph = await jira.loadGraph({ projectKey: projectOf(key), extraKeys: [key], as });
  const impact = analyzeImpact(graph, key);
  if (!impact.inSafetyScope) throw new jira.UserError(impact.message);
  const node = graph.nodes.get(key);
  const authorId = node.assignee && node.assignee.accountId;
  if (accountId && authorId && accountId === authorId && (impact.highestAsil === 'C' || impact.highestAsil === 'D')) {
    throw new jira.UserError(`Self-approval blocked: ${key} touches ASIL ${impact.highestAsil}; the impact analysis must be signed off by someone other than the assignee.`);
  }
  if (cloudId && accountId && authorId && (impact.highestAsil === 'C' || impact.highestAsil === 'D')) {
    const ind = await checkIndependence({ authorAccountId: authorId, reviewerAccountId: accountId, highestAsil: impact.highestAsil }).catch(() => null);
    if (ind && ind.status === 'VIOLATION' && ind.sharedTeams && ind.sharedTeams.length > 0) {
      throw new jira.UserError(
        `Independent review required: ${key} touches ASIL ${impact.highestAsil} and you share team(s) (${ind.sharedTeams.map((t) => t.name).join(', ')}) with the author.`,
      );
    }
  }
  const record = {
    at: new Date().toISOString(),
    by: accountId || null,
    byName: displayName || null,
    decision: d,
    rationale: String(rationale || '').slice(0, 2000),
    highestAsil: impact.highestAsil,
    blastRadius: impact.blastRadius,
    openFindings: impact.gaps.map((g) => g.ruleId),
    reverification: impact.reverification.map((t) => t.key),
  };
  const records = await getImpactRecords(key);
  records.push(record);
  await kvs.set(recordsKey(key), records.slice(-MAX_RECORDS));
  await jira.addComment(key, impactCommentAdf(impact, record), { as });
  if (d !== 'REJECTED') await jira.addLabels(key, ['fusa-impact-assessed'], { as });
  return { issueKey: key, record, impact };
}

/**
 * Release gate used by the workflow validator: ASIL C/D items may only move to
 * Done when they have no blocker findings and an approved impact analysis.
 */
export async function gateCheck(issueKey) {
  const key = jira.normaliseIssueKey(issueKey);
  const graph = await jira.loadGraph({ projectKey: projectOf(key), extraKeys: [key], as: 'app' });
  const impact = analyzeImpact(graph, key);
  if (!impact.inSafetyScope) return { ok: true };
  if (!(impact.highestAsil === 'C' || impact.highestAsil === 'D')) return { ok: true };
  const blockers = impact.gaps.filter((g) => g.severity === 'blocker');
  if (blockers.length) {
    return { ok: false, message: `SafetyThread: ASIL ${impact.highestAsil} item has blocking findings: ${blockers.map((b) => `${b.ruleId} ${b.message}`).join(' | ')}`.slice(0, 1000) };
  }
  const node = graph.nodes.get(key);
  if (node.level === LEVELS.IMPLEMENTATION) {
    const records = await getImpactRecords(key);
    const last = records[records.length - 1];
    if (!last || last.decision === 'REJECTED') {
      return { ok: false, message: `SafetyThread: ${key} touches ASIL ${impact.highestAsil}. Record an approved change impact analysis in the SafetyThread panel before completing it.` };
    }
    const stale = findStaleItems(graph, key, last.at);
    if (stale.length) {
      return {
        ok: false,
        message: `SafetyThread: Impact analysis for ${key} is stale because ${stale.map((s) => s.key).join(', ')} changed after sign-off (${last.at.slice(0, 10)}). Re-assess and record a new sign-off.`,
      };
    }
  }
  return { ok: true };
}

/** Runs async jobs with bounded concurrency, preserving result order. */
async function runPool(jobs, size) {
  const results = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next;
      next += 1;
      results[i] = await jobs[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, jobs.length) }, worker));
  return results;
}

/**
 * Creates the AEB demo safety case in a project. Idempotent and resumable per
 * project: items, links and transitions that already exist are kept, and only
 * what is missing (e.g. after an interrupted run) is added.
 */
export async function seedDemo({ projectKey, as = 'user' }) {
  const key = jira.normaliseProjectKey(projectKey);
  const existing = await jira.searchIssues(`project = "${key}" AND labels = ${DEMO_LABEL}`, { as, limit: 100 });
  const bySummary = new Map(existing.map((i) => [i.fields.summary, i]));
  const missing = DEMO_ITEMS.filter((item) => !bySummary.has(item.summary));

  const project = await jira.getProject(key, { as });
  const types = (project.issueTypes || []).filter((t) => !t.subtask);
  const pick = (...names) => types.find((t) => names.includes(t.name)) || types[0];
  if (!types.length) throw new jira.UserError(`Project ${key} has no usable issue types.`);
  const implType = pick('Story', 'Task');
  const reqType = pick('Task', 'Story');
  const testType = pick('Task', 'Story');

  const linkTypes = await jira.getLinkTypes({ as });
  const linkType = (linkTypes.find((l) => l.name === 'Relates') || linkTypes[0] || {}).name;
  if (!linkType) throw new jira.UserError('No issue link types are configured in this Jira site.');

  // One bulk call creates all missing issues (keeps the resolver well inside its time limit).
  const created = missing.length
    ? await jira.createIssuesBulk(
        missing.map((item) => {
          const type = item.ref.startsWith('IMPL') ? implType : item.ref.startsWith('TEST') ? testType : reqType;
          return { project: { key }, issuetype: { id: type.id }, summary: item.summary, labels: [...item.labels, DEMO_LABEL] };
        }),
        { as },
      )
    : [];
  const createdKey = new Map(missing.map((item, i) => [item.ref, created[i] && created[i].key]));
  const keyOf = new Map(DEMO_ITEMS.map((item) => [item.ref, bySummary.has(item.summary) ? bySummary.get(item.summary).key : createdKey.get(item.ref)]));
  if ([...keyOf.values()].some((k) => !k)) throw new jira.UserError('Jira did not create all demo issues. Check that the project allows creating Tasks/Stories with labels.');

  // Links already present (from an earlier, interrupted run) are not duplicated.
  const linked = new Set();
  for (const i of existing) {
    for (const l of i.fields.issuelinks || []) {
      const o = l.outwardIssue || l.inwardIssue;
      if (o && o.key) {
        linked.add(`${i.key}|${o.key}`);
        linked.add(`${o.key}|${i.key}`);
      }
    }
  }
  const linkJobs = DEMO_ITEMS.flatMap((item) =>
    item.links
      .filter((target) => !linked.has(`${keyOf.get(target)}|${keyOf.get(item.ref)}`))
      .map((target) => () => jira.linkIssues(keyOf.get(target), keyOf.get(item.ref), linkType, { as })),
  );
  await runPool(linkJobs, 6);

  const statusOf = new Map(existing.map((i) => [i.key, i.fields.status && i.fields.status.statusCategory && i.fields.status.statusCategory.key]));
  const transitionJobs = DEMO_ITEMS.filter((item) => item.status !== 'new' && statusOf.get(keyOf.get(item.ref)) !== item.status && statusOf.get(keyOf.get(item.ref)) !== 'done').map((item) => async () => {
    const k = keyOf.get(item.ref);
    try {
      if (item.status === 'done') {
        // Some workflows need In Progress before Done.
        const ok = await jira.transitionToCategory(k, 'done', { as });
        if (!ok) {
          await jira.transitionToCategory(k, 'indeterminate', { as });
          await jira.transitionToCategory(k, 'done', { as });
        }
      } else {
        await jira.transitionToCategory(k, 'indeterminate', { as });
      }
      return true;
    } catch (_) {
      return false; // workflow may forbid it; the analysis still works
    }
  });
  const transitioned = (await runPool(transitionJobs, 6)).filter(Boolean).length;
  const links = linkJobs.length;
  if (!missing.length && !links && !transitionJobs.length) return { created: 0, alreadyPresent: existing.length, projectKey: key, flagship: keyOf.get('IMPL-2') };
  return {
    created: missing.length,
    resumed: existing.length > 0,
    links,
    transitioned,
    projectKey: key,
    keys: Object.fromEntries(keyOf),
    flagship: keyOf.get('IMPL-2'),
  };
}

/**
 * Deletes all seeded AEB demo issues (labelled safetythread-demo) in a project.
 */
export async function removeDemo({ projectKey, as = 'user' }) {
  const key = jira.normaliseProjectKey(projectKey);
  const existing = await jira.searchIssues(`project = "${key}" AND labels = ${DEMO_LABEL}`, { as, limit: 100 });
  if (!existing.length) return { deleted: 0, projectKey: key };
  const jobs = existing.map((i) => async () => {
    await jira.deleteIssue(i.key, { as });
    return i.key;
  });
  const deleted = await runPool(jobs, 6);
  return { deleted: deleted.length, projectKey: key };
}

const QUICK_FIX_CHILD_SPEC = {
  'HAZ-001': { roleLabel: 'fusa-safety-goal', prefix: 'Safety Goal for', issueTypePref: ['Task', 'Story'] },
  'SG-002': { roleLabel: 'fusa-fsr', prefix: 'FSR for', issueTypePref: ['Task', 'Story'] },
  'FSR-001': { roleLabel: 'fusa-tsr', prefix: 'TSR for', issueTypePref: ['Task', 'Story'] },
  'TSR-001': { roleLabel: 'fusa-impl', prefix: 'Implement', issueTypePref: ['Story', 'Task'] },
  'VER-001': { roleLabel: 'fusa-test', prefix: 'Verify', issueTypePref: ['Task', 'Story'] },
};

/**
 * Applies a one-click fix for supported traceability findings:
 * - HAZ-001 / SG-002 / FSR-001 / TSR-001 / VER-001: creates and links the missing downstream item.
 * - ASIL-001: raises the issue's ASIL label to match its inherited ASIL.
 * - SG-001: adds an asil-d label (or provided asil).
 */
export async function quickFixFinding({ issueKey, ruleId, asil, as = 'user' }) {
  const key = jira.normaliseIssueKey(issueKey);
  const projectKey = projectOf(key);
  const graph = await jira.loadGraph({ projectKey, extraKeys: [key], as });
  const node = graph.nodes.get(key);
  if (!node) throw new jira.UserError(`Issue ${key} not found in safety scope.`);

  if (ruleId === 'ASIL-001') {
    const targetAsil = node.inheritedAsil || asil;
    if (!targetAsil) throw new jira.UserError(`Cannot determine inherited ASIL for ${key}.`);
    const oldLabels = (node.labels || []).filter((l) => /^asil-(qm|[abcd])$/.test(l));
    if (oldLabels.length) await jira.removeLabels(key, oldLabels, { as });
    const newLabel = `asil-${targetAsil.toLowerCase()}`;
    await jira.addLabels(key, [newLabel], { as });
    return { fixed: true, ruleId, issueKey: key, action: `Updated ASIL label on ${key} to ${newLabel}.` };
  }

  if (ruleId === 'SG-001') {
    if (!asil) {
      throw new jira.UserError('SG-001 requires an explicit HARA-justified ASIL (QM, A, B, C, or D). SafetyThread will not silently assign asil-d.');
    }
    const target = String(asil).toUpperCase();
    const newLabel = `asil-${target.toLowerCase()}`;
    await jira.addLabels(key, [newLabel], { as });
    return { fixed: true, ruleId, issueKey: key, action: `Added ${newLabel} label to ${key}.` };
  }

  const spec = QUICK_FIX_CHILD_SPEC[ruleId];
  if (!spec) throw new jira.UserError(`Quick fix is not available for rule ${ruleId}.`);

  const project = await jira.getProject(projectKey, { as });
  const types = (project.issueTypes || []).filter((t) => !t.subtask);
  if (!types.length) throw new jira.UserError(`Project ${projectKey} has no usable issue types.`);
  const issueType = types.find((t) => spec.issueTypePref.includes(t.name)) || types[0];

  const linkTypes = await jira.getLinkTypes({ as });
  const linkType = (linkTypes.find((l) => l.name === 'Relates') || linkTypes[0] || {}).name;
  if (!linkType) throw new jira.UserError('No issue link types are configured in this Jira site.');

  const labels = [spec.roleLabel];
  if (node.asil && spec.roleLabel !== 'fusa-test') labels.push(`asil-${node.asil.toLowerCase()}`);

  const created = await jira.createIssue(
    {
      project: { key: projectKey },
      issuetype: { id: issueType.id },
      summary: `${spec.prefix} ${key}: ${node.summary}`.slice(0, 240),
      labels,
    },
    { as },
  );
  await jira.linkIssues(key, created.key, linkType, { as });
  return {
    fixed: true,
    ruleId,
    issueKey: key,
    createdKey: created.key,
    action: `Created ${created.key} (${spec.roleLabel}) and linked it to ${key}.`,
  };
}

/**
 * Generates a Markdown ISO 26262 Safety Case / Traceability Report for export.
 */
export async function exportSafetyCase({ projectKey, fixVersion, as = 'user' }) {
  const r = await projectReadiness({ projectKey, fixVersion, as });
  const lines = [
    `# SafetyThread ISO 26262 Safety Case Report — ${r.projectKey}${r.fixVersion ? ` (${r.fixVersion})` : ''}`,
    '',
    '> **Engineering Support Disclaimer:** This report is an engineering traceability and assurance summary. It does **not** constitute formal ISO 26262 safety approval, homologation, or release certification.',
    '',
    `- **Generated:** ${new Date().toISOString()}`,
    `- **Rule Registry Version:** ${REGISTRY_VERSION}`,
    `- **Verdict:** ${r.verdict} (${r.score}/100)`,
    `- **Blocking findings:** ${r.blockers} | **Major findings:** ${r.majors}`,
    `- **Verification coverage:** ${r.verifiedRequirementCount}/${r.requirementCount} (${r.verificationCoverage}%)`,
    `- **Tests:** ${r.tests.passed} passed / ${r.tests.failed} failed / ${r.tests.pending} pending`,
    '',
    '## GSN-Informed Safety Argument Summary',
    '',
    `- **Top Claim (G1):** ${r.projectKey} system safety goals are traced and verified.`,
    `- **Strategy (S1):** Argument over each HARA Safety Goal, ASIL inheritance/decomposition, and verification evidence.`,
    `- **Unresolved Defeaters:** ${r.blockers} blocker(s) and ${r.majors} major finding(s) must be resolved or dispositioned.`,
    '',
    '## Traceability Matrix by Safety Goal',
    '',
    '| Safety Goal | ASIL | Hazards | Reqs | Impl | Tests (Pass/Fail) | Verified |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...r.matrix.map(
      (m) =>
        `| ${m.key} ${m.summary.replace(/\|/g, '/')} | ${m.asil || '—'} | ${m.hazards.join(', ') || '—'} | ${m.requirements} | ${m.implementations} | ${m.tests} (${m.passedTests}/${m.failedTests}) | ${m.coverage}% |`,
    ),
    '',
    `## Open Findings (${r.gaps.length})`,
    '',
    '| Severity | Rule | Issue | Level | ASIL | Problem | Recommended Fix |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...r.gaps.map(
      (g) =>
        `| ${g.severity.toUpperCase()} | ${g.ruleId} | ${g.key} | ${g.level} | ${g.asil} | ${g.message.replace(/\|/g, '/')} | ${g.fix.replace(/\|/g, '/')} |`,
    ),
  ];
  return { projectKey: r.projectKey, fixVersion: r.fixVersion, markdown: lines.join('\n') };
}

/**
 * Real-time trigger handler for avi:jira:updated:issue.
 * If an ASIL C/D item with an approved impact sign-off is modified, marks it
 * with the `fusa-impact-stale` label once so teams see it immediately in Jira.
 */
export async function handleIssueUpdated(issueKey) {
  if (!issueKey) return { skipped: true };
  const key = jira.normaliseIssueKey(issueKey);
  const records = await getImpactRecords(key);
  if (!records.length) return { skipped: true, reason: 'no_signoff' };
  const last = records[records.length - 1];
  if (last.decision === 'REJECTED' || last.staleNotifiedAt) return { skipped: true };
  const graph = await jira.loadGraph({ projectKey: projectOf(key), extraKeys: [key], as: 'app' });
  const impact = analyzeImpact(graph, key);
  if (!impact.inSafetyScope || !(impact.highestAsil === 'C' || impact.highestAsil === 'D')) return { skipped: true };
  const stale = findStaleItems(graph, key, last.at);
  if (!stale.length) return { skipped: true };
  last.staleNotifiedAt = new Date().toISOString();
  await kvs.set(recordsKey(key), records.slice(-MAX_RECORDS));
  await jira.addLabels(key, ['fusa-impact-stale'], { as: 'app' }).catch(() => {});
  return { flagged: true, issueKey: key, staleCount: stale.length };
}
