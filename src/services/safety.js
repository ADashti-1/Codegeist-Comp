import { kvs } from '@forge/kvs';
import { analyzeImpact, assessReadiness, threadFor, traceMatrix, LEVELS, LEVEL_NAMES, SUSPECT_LABEL, materialChanges, suspectTargets } from '../domain/model';
import { DEMO_ITEMS, DEMO_LABEL } from '../domain/demo-data';
import * as jira from './jira';
import { getGraphContext } from './teamworkGraph';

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
  const suspectInfo = node && node.suspect ? await getSuspectRecord(key) : null;
  // For an upstream item: which of its tests are currently suspect.
  const suspectDownstream = impact.inSafetyScope ? impact.reverification.filter((t) => t.result === 'SUSPECT' && t.key !== key).map((t) => t.key) : [];
  return {
    issueKey: key,
    suspectInfo,
    suspectDownstream,
    assignee: node && node.assignee ? node.assignee : null,
    impact,
    thread,
    records,
    latestRecord: records.length ? records[records.length - 1] : null,
    graphContext,
  };
}

export async function projectReadiness({ projectKey, fixVersion, as = 'user' }) {
  const key = jira.normaliseProjectKey(projectKey);
  const graph = await jira.loadGraph({ projectKey: key, fixVersion: fixVersion || undefined, as });
  const readiness = assessReadiness(graph);
  return { projectKey: key, fixVersion: fixVersion || null, ...readiness, matrix: traceMatrix(graph) };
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
export async function recordImpactAnalysis({ issueKey, decision, rationale, as = 'user' }) {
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
  }
  return { ok: true };
}

/* -------------------------------------------------------------------------- */
/* Suspect links: live re-verification tracking (ISO 26262-8 clause 8)        */
/* -------------------------------------------------------------------------- */

const suspectKey = (issueKey) => `suspect:${issueKey}`;

export async function getSuspectRecord(issueKey) {
  return (await kvs.get(suspectKey(issueKey))) || null;
}

function suspectCommentAdf(source, fields, at) {
  return {
    type: 'doc',
    version: 1,
    content: [
      { type: 'heading', attrs: { level: 3 }, content: [adfText('SafetyThread: verification is now suspect')] },
      para(
        adfText('This test passed before '),
        adfText(source.key, [{ type: 'strong' }]),
        adfText(` (${source.level}${source.asil ? `, ASIL ${source.asil}` : ''}: ${source.summary}) changed its ${fields.join(', ')} on ${at.slice(0, 10)}.`),
      ),
      para(adfText('Its result no longer counts as evidence. Re-run it against the changed requirement and move it to Done again; SafetyThread then clears the flag automatically.')),
      para(adfText('ISO 26262-8 clause 8: changes require impact analysis and re-verification.', [{ type: 'em' }])),
    ],
  };
}

/**
 * Trigger handler for avi:jira:updated:issue (self-generated events are filtered
 * out in the manifest, so the app never reacts to its own label changes).
 *  - Requirement/goal/hazard/implementation content changed => every passed
 *    test in its re-verification set is labelled fusa-suspect, with a comment.
 *  - A suspect test moved to Done again => the flag is cleared.
 */
export async function handleIssueUpdated(event) {
  const key = event && event.issue && event.issue.key;
  if (!key) return { skipped: 'no issue key' };
  const items = (event.changelog && (event.changelog.items || (event.changelog.histories && event.changelog.histories[0] && event.changelog.histories[0].items))) || [];
  const fields = materialChanges(items);
  const statusChanged = items.some((i) => String((i && (i.field || i.fieldId)) || '').toLowerCase() === 'status');
  if (!fields.length && !statusChanged) return { skipped: 'no relevant change' };

  const graph = await jira.loadGraph({ projectKey: projectOf(key), extraKeys: [key], as: 'app' });
  const node = graph.nodes.get(key);
  if (!node) return { skipped: 'not in a safety thread' };

  if (node.level === LEVELS.VERIFICATION) {
    if (statusChanged && node.suspect && node.statusCategory === 'done' && !node.testFailed) {
      await jira.removeLabels(key, [SUSPECT_LABEL], { as: 'app' });
      await kvs.delete(suspectKey(key));
      await jira.addComment(
        key,
        { type: 'doc', version: 1, content: [para(adfText('SafetyThread: re-verified after the upstream change. Suspect flag cleared.'))] },
        { as: 'app' },
      );
      return { cleared: [key] };
    }
    return { skipped: 'test update without re-verification' };
  }
  if (!fields.length) return { skipped: 'status change on a non-test item' };

  const targets = suspectTargets(graph, key);
  const at = new Date().toISOString();
  const source = { key, summary: node.summary, level: LEVEL_NAMES[node.level], asil: node.asil || null };
  await runPool(
    targets.map((t) => async () => {
      await jira.addLabels(t.key, [SUSPECT_LABEL], { as: 'app' });
      await kvs.set(suspectKey(t.key), { source, fields, at, by: (event && event.atlassianId) || null });
      await jira.addComment(t.key, suspectCommentAdf(source, fields, at), { as: 'app' });
    }),
    4,
  );
  return { flagged: targets.map((t) => t.key), source: key, fields };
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

/* -------------------------------------------------------------------------- */
/* Bring your own data: classify an issue and trace it into a thread           */
/* -------------------------------------------------------------------------- */

const LEVEL_CODES = ['HAZ', 'SG', 'FSR', 'TSR', 'IMPL', 'TEST'];
const ASIL_CODES = ['QM', 'A', 'B', 'C', 'D'];
const ASIL_LABEL_RE = /^asil-(qm|a|b|c|d)$/i;

/** Safety items in the issue's project it can be traced to, most upstream first. */
export async function traceCandidates({ issueKey, as = 'user' }) {
  const key = jira.normaliseIssueKey(issueKey);
  const graph = await jira.loadGraph({ projectKey: projectOf(key), as });
  return [...graph.nodes.values()]
    .filter((n) => n.key !== key && n.level !== LEVELS.VERIFICATION)
    .sort((a, b) => a.level - b.level || a.key.localeCompare(b.key, undefined, { numeric: true }))
    .slice(0, 200)
    .map((n) => ({ key: n.key, summary: n.summary, level: LEVEL_CODES[n.level], asil: n.asil || null }));
}

/**
 * Puts an issue into the safety lifecycle: sets its level label (replacing any
 * other level label), optionally its ASIL (empty = inherit from what it traces
 * to), and optionally links it to an existing safety item.
 */
export async function classifyIssue({ issueKey, level, asil, traceTo, as = 'user' }) {
  const key = jira.normaliseIssueKey(issueKey);
  const idx = LEVEL_CODES.indexOf(String(level || '').toUpperCase());
  if (idx < 0) throw new jira.UserError(`Choose a lifecycle level: ${LEVEL_CODES.join(', ')}.`);
  const asilCode = asil ? String(asil).toUpperCase().replace(/^ASIL[\s-]*/, '') : null;
  if (asilCode && !ASIL_CODES.includes(asilCode)) throw new jira.UserError('ASIL must be QM, A, B, C or D (or empty to inherit).');
  const target = traceTo ? jira.normaliseIssueKey(traceTo) : null;
  if (target === key) throw new jira.UserError('An item cannot trace to itself.');

  const issue = await jira.getIssue(key, { as });
  const current = (issue.fields && issue.fields.labels) || [];
  const levelLabel = jira.ROLE_LABEL_LIST[idx];
  const remove = current.filter((l) => (jira.ROLE_LABEL_LIST.includes(l.toLowerCase()) && l.toLowerCase() !== levelLabel) || (asilCode && ASIL_LABEL_RE.test(l) && l.toLowerCase() !== `asil-${asilCode.toLowerCase()}`));
  const add = [levelLabel, ...(asilCode ? [`asil-${asilCode.toLowerCase()}`] : [])].filter((l) => !current.map((c) => c.toLowerCase()).includes(l));
  await jira.updateLabels(key, { add, remove }, { as });

  let linked = false;
  if (target) {
    const already = (issue.fields.issuelinks || []).some((l) => ((l.outwardIssue || l.inwardIssue) || {}).key === target);
    if (!already) {
      const types = await jira.getLinkTypes({ as });
      const type = (types.find((t) => t.name === 'Relates') || types[0] || {}).name;
      if (!type) throw new jira.UserError('No issue link types are configured in this Jira site.');
      await jira.linkIssues(target, key, type, { as });
      linked = true;
    }
  }
  return { issueKey: key, level: LEVEL_NAMES[idx], added: add, removed: remove, tracedTo: target, linked };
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
