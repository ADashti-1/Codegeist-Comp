import { kvs } from '@forge/kvs';
import { analyzeImpact, assessReadiness, threadFor, traceMatrix, threadFingerprint, LEVELS, LEVEL_NAMES, LEVEL_SHORT, SUSPECT_LABEL, materialChanges, suspectTargets, testResult } from '../domain/model';
import { DEMO_ITEMS, DEMO_LABEL } from '../domain/demo-data';
import * as jira from './jira';
import { getGraphContext, getBuildEvidence } from './teamworkGraph';
import { sha256, canonicalJson, appendSealed, verifyChain } from './audit';
import * as confluence from './confluence';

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

const draftKey = (issueKey) => `draft:${issueKey}`;
const reverifyKey = (issueKey) => `reverify:${issueKey}`;

/** SHA-256 of what an impact analysis was based on (item + everything upstream). */
export function threadDigest(graph, key) {
  const fp = threadFingerprint(graph, key);
  return fp ? sha256(fp) : null;
}

export async function getDraft(issueKey) {
  return (await kvs.get(draftKey(issueKey))) || null;
}

export async function getReverifications(issueKey) {
  return (await kvs.get(reverifyKey(issueKey))) || [];
}

/** Latest sign-off with "stale" set when the analysed thread has changed since. */
function withStaleness(record, currentDigest) {
  if (!record) return null;
  return { ...record, stale: !!(record.threadDigest && currentDigest && record.threadDigest !== currentDigest) };
}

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
  const currentDigest = impact.inSafetyScope ? threadDigest(graph, key) : null;
  const isTest = node && node.level === LEVELS.VERIFICATION;
  const [draft, reverifications, buildEvidence] = await Promise.all([
    getDraft(key),
    isTest ? getReverifications(key) : Promise.resolve([]),
    // A suspect test: which linked CI builds would count as evidence (passing, newer than the change).
    suspectInfo && withGraph ? qualifyingBuilds(cloudId, node, suspectInfo.at) : Promise.resolve(null),
  ]);
  return {
    issueKey: key,
    suspectInfo,
    buildEvidence,
    suspectDownstream,
    assignee: node && node.assignee ? node.assignee : null,
    impact,
    thread,
    records,
    latestRecord: withStaleness(records.length ? records[records.length - 1] : null, currentDigest),
    auditIntegrity: verifyChain(records),
    draft,
    reverifications,
    reverificationIntegrity: verifyChain(reverifications),
    graphContext,
  };
}

export async function projectReadiness({ projectKey, fixVersion, as = 'user' }) {
  const key = jira.normaliseProjectKey(projectKey);
  const t0 = Date.now();
  const graph = await jira.loadGraph({ projectKey: key, fixVersion: fixVersion || undefined, as });
  const t1 = Date.now();
  const readiness = assessReadiness(graph);
  const matrix = traceMatrix(graph);
  // Shown in the cockpit footer: how long the server took for this many items.
  const timing = { loadMs: t1 - t0, analyseMs: Date.now() - t1, items: graph.nodes.size, capped: !!graph.capped, maxIssues: graph.maxIssues };
  return { projectKey: key, fixVersion: fixVersion || null, ...readiness, matrix, timing, toolNote: TOOL_NOTE };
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
  if (record.aiDraftAssisted) lines.push('Rationale drafted by the Rovo Safety Assessor (AI) and reviewed, edited and decided by the signer.');
  if (impact.gaps.length) lines.push(`Open findings at sign-off: ${impact.gaps.map((g) => g.ruleId).join(', ')}`);
  if (record.hash) lines.push(`Record seal (SHA-256): ${record.hash.slice(0, 16)}…`);
  return {
    type: 'doc',
    version: 1,
    content: [
      { type: 'heading', attrs: { level: 3 }, content: [adfText('SafetyThread change impact analysis')] },
      bullet(lines),
      para(adfText('Change management record (ISO 26262-8:2018 clause 8), sealed in the SafetyThread audit trail.', [{ type: 'em' }])),
    ],
  };
}

/** Records an impact analysis decision: KVS audit trail + Jira comment + label. */
export async function recordImpactAnalysis({ issueKey, decision, rationale, usedDraft = undefined, as = 'user' }) {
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
  const records = await getImpactRecords(key);
  const integrity = verifyChain(records);
  if (!integrity.ok) throw new jira.UserError(`The audit trail of ${key} failed its integrity check (${integrity.reason}). Ask an administrator to investigate before recording new decisions.`);
  const draft = await getDraft(key);
  const { chain, record } = appendSealed(
    records,
    {
      at: new Date().toISOString(),
      by: accountId || null,
      byName: displayName || null,
      decision: d,
      rationale: String(rationale || '').slice(0, 2000),
      aiDraftAssisted: !!draft && usedDraft !== false,
      highestAsil: impact.highestAsil,
      blastRadius: impact.blastRadius,
      openFindings: impact.gaps.map((g) => g.ruleId),
      reverification: impact.reverification.map((t) => t.key),
      // What was analysed: a later change to the item or anything upstream makes this approval stale.
      threadDigest: threadDigest(graph, key),
    },
    MAX_RECORDS,
  );
  await kvs.set(recordsKey(key), chain);
  if (draft) await kvs.delete(draftKey(key));
  await jira.addComment(key, impactCommentAdf(impact, record), { as });
  if (d !== 'REJECTED') await jira.addLabels(key, ['fusa-impact-assessed'], { as });
  return { issueKey: key, record, impact };
}

/**
 * Saves an AI-drafted impact-analysis rationale for a human to review. Drafts
 * carry no decision: only a person can approve or reject, in the Sign-off tab.
 */
export async function saveImpactDraft({ issueKey, draft, as = 'user' }) {
  const key = jira.normaliseIssueKey(issueKey);
  const text = String(draft || '').trim();
  if (text.length < 20) throw new jira.UserError('The draft is too short to be useful; include the affected goals, tests to re-run and conditions.');
  const graph = await jira.loadGraph({ projectKey: projectOf(key), extraKeys: [key], as });
  const impact = analyzeImpact(graph, key);
  if (!impact.inSafetyScope) throw new jira.UserError(impact.message);
  const me = await jira.getMyself();
  const record = { text: text.slice(0, 4000), at: new Date().toISOString(), source: 'Rovo Safety Assessor (AI draft)', requestedBy: me.accountId || null, requestedByName: me.displayName || null };
  await kvs.set(draftKey(key), record);
  return { issueKey: key, draft: record, highestAsil: impact.highestAsil };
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
    const integrity = verifyChain(records);
    if (!integrity.ok) {
      return { ok: false, message: `SafetyThread: the impact-analysis audit trail of ${key} failed its integrity check (${integrity.reason}).` };
    }
    const last = withStaleness(records[records.length - 1], threadDigest(graph, key));
    if (!last || last.decision === 'REJECTED') {
      return { ok: false, message: `SafetyThread: ${key} touches ASIL ${impact.highestAsil}. Record an approved change impact analysis in the SafetyThread panel before completing it.` };
    }
    if (last.stale) {
      return { ok: false, message: `SafetyThread: the approved impact analysis of ${key} (${last.at.slice(0, 10)}) predates a change to the item or its requirements. Record a new impact analysis for the changed thread.` };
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
      para(
        adfText(
          'Its result no longer counts as evidence. Re-run it against the changed requirement, then either record the run with its evidence (report link or build) in the SafetyThread panel, or let a passing CI build linked to this test clear it. Moving the test to Done alone does not clear the flag.',
        ),
      ),
      para(adfText('ISO 26262-8:2018 clause 8 (change management): a change requires impact analysis and re-verification.', [{ type: 'em' }])),
    ],
  };
}

const PASSING_BUILD = /^(SUCCESSFUL|SUCCESS|PASSED|PASS)$/;

/**
 * Passing CI builds linked to a test that are newer than the upstream change
 * (Teamwork Graph). Only these qualify as re-verification evidence.
 */
async function qualifyingBuilds(cloudId, node, since) {
  if (!cloudId || !node || !node.id) return { available: false, builds: [] };
  const ev = await getBuildEvidence(cloudId, node.id);
  if (!ev.available) return { available: false, builds: [] };
  const builds = ev.builds
    .filter((b) => PASSING_BUILD.test(b.state) && (!since || Date.parse(b.at) > Date.parse(since)))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return { available: true, builds };
}

/** Appends a sealed re-verification record and clears or converts the suspect flag. */
async function closeSuspect({ key, result, evidence, notes, method, by, byName, suspect, as }) {
  const records = await getReverifications(key);
  const { chain, record } = appendSealed(
    records,
    {
      at: new Date().toISOString(),
      by: by || null,
      byName: byName || null,
      result,
      method,
      evidence: String(evidence || '').slice(0, 500),
      notes: String(notes || '').slice(0, 1000),
      afterChange: suspect ? { key: suspect.source.key, fields: suspect.fields, at: suspect.at } : null,
    },
    MAX_RECORDS,
  );
  await kvs.set(reverifyKey(key), chain);
  await kvs.delete(suspectKey(key));
  await jira.updateLabels(key, result === 'PASSED' ? { remove: [SUSPECT_LABEL, 'test-failed'] } : { add: ['test-failed'], remove: [SUSPECT_LABEL] }, { as });
  const lines = [
    `Result: ${result}${method === 'build' ? ' (CI build)' : ''}`,
    `Evidence: ${record.evidence || 'none given'}`,
    `Recorded by: ${record.byName || (method === 'build' ? 'SafetyThread (from the Teamwork Graph)' : 'unknown')}`,
  ];
  if (record.afterChange) lines.push(`Re-verifies the change to ${record.afterChange.key} (${record.afterChange.fields.join(', ')}) on ${record.afterChange.at.slice(0, 10)}`);
  if (record.notes) lines.push(`Notes: ${record.notes}`);
  lines.push(`Record seal (SHA-256): ${record.hash.slice(0, 16)}…`);
  await jira.addComment(
    key,
    {
      type: 'doc',
      version: 1,
      content: [
        { type: 'heading', attrs: { level: 3 }, content: [adfText(result === 'PASSED' ? 'SafetyThread: re-verified, suspect flag cleared' : 'SafetyThread: re-verification FAILED')] },
        bullet(lines),
      ],
    },
    { as },
  );
  return record;
}

/**
 * Records a re-run of a test from the issue panel, by the signed-in user
 * (identity from the platform, never from the caller). Evidence is either a
 * reference the user gives (report link, HIL log) or a CI build ID, which the
 * server re-checks in the Teamwork Graph: it must be passing and newer than the
 * upstream change. PASSED clears the suspect flag, FAILED turns it into
 * test-failed. Sealed into the test's own audit trail.
 */
export async function recordReverification({ issueKey, result, evidence, notes, buildId, cloudId, as = 'user' }) {
  const key = jira.normaliseIssueKey(issueKey);
  const graph = await jira.loadGraph({ projectKey: projectOf(key), extraKeys: [key], as });
  const node = graph.nodes.get(key);
  if (!node || node.level !== LEVELS.VERIFICATION) throw new jira.UserError(`${key} is not a verification item (label fusa-test).`);
  const suspect = node.suspect ? await getSuspectRecord(key) : null;

  let r = String(result || '').trim().toUpperCase();
  let ev = String(evidence || '').trim();
  let method = 'manual';
  if (buildId) {
    const { available, builds } = await qualifyingBuilds(cloudId, node, suspect && suspect.at);
    if (!available) throw new jira.UserError('CI build evidence is not available from the Teamwork Graph right now; record the run with a report reference instead.');
    const build = builds.find((b) => b.id === String(buildId));
    if (!build) throw new jira.UserError('That build is not a passing build newer than the change, so it cannot clear the flag.');
    r = 'PASSED';
    ev = `${build.name} ${build.state} at ${build.at}${build.url ? ` ${build.url}` : ''}`;
    method = 'build';
  }
  if (!['PASSED', 'FAILED'].includes(r)) throw new jira.UserError('Result must be PASSED or FAILED.');
  if (ev.length < 4) throw new jira.UserError('Give the evidence for this run: a test report link, CI build ID or HIL log reference.');
  const integrity = verifyChain(await getReverifications(key));
  if (!integrity.ok) throw new jira.UserError(`The re-verification trail of ${key} failed its integrity check (${integrity.reason}).`);
  const me = await jira.getMyself();
  const record = await closeSuspect({ key, result: r, evidence: ev, notes, method, by: me.accountId, byName: me.displayName, suspect, as });
  return { issueKey: key, record, wasSuspect: !!node.suspect, previousResult: testResult(node) };
}

/**
 * Trigger handler for avi:jira:updated:issue (self-generated events are filtered
 * out in the manifest, so the app never reacts to its own label changes).
 *  - Requirement/goal/hazard/implementation content changed => every passed
 *    test in its re-verification set is labelled fusa-suspect, with a comment.
 *  - A suspect test moved to Done is NOT cleared: a status change is not
 *    evidence. It stays suspect and the issue is told (once) how to record the
 *    re-run with evidence in the panel.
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
      const suspect = await getSuspectRecord(key);
      if (suspect && !suspect.toldNoEvidence) {
        await kvs.set(suspectKey(key), { ...suspect, toldNoEvidence: true });
        await jira.addComment(
          key,
          {
            type: 'doc',
            version: 1,
            content: [
              para(
                adfText(
                  `SafetyThread: this test was moved to Done, but a status change is not evidence: there is no recorded run newer than the change to ${suspect.source.key} on ${suspect.at.slice(0, 10)}, so it is still suspect. Record the re-run with its report reference, or pick a passing CI build linked to this issue, under Re-verify in the SafetyThread panel.`,
                ),
              ),
            ],
          },
          { as: 'app' },
        );
      }
      return { kept: [key], reason: 'no evidence newer than the change' };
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
/* Release baselines: frozen, sealed safety-case snapshots                     */
/* -------------------------------------------------------------------------- */

const baselineIndexKey = (projectKey) => `baselines:${projectKey}`;
const baselineKey = (projectKey, id) => `baseline:${projectKey}:${id}`;
const MAX_BASELINES = 30;
const MAX_SNAPSHOT_CHARS = 200000; // app storage values are limited in size

export const TOOL_NOTE =
  'SafetyThread supports ISO 26262 traceability and change management; it does not certify compliance. If its output is used as safety-case evidence, confidence in the tool must be established per ISO 26262-8:2018 clause 11 (confidence in the use of software tools).';

/**
 * Freezes the current safety case of a project (optionally one fix version):
 * verdict, health breakdown, matrix, every finding, every item and the latest
 * sign-off per implementation. Sealed with SHA-256 and chained to the previous
 * baseline, so later edits to Jira cannot silently change what was released.
 */
export async function createBaseline({ projectKey, fixVersion, label, as = 'user' }) {
  const key = jira.normaliseProjectKey(projectKey);
  const name = String(label || '').trim().slice(0, 80);
  if (!name) throw new jira.UserError('Give the baseline a name, e.g. "AEB 2.3 release candidate".');
  const graph = await jira.loadGraph({ projectKey: key, fixVersion: fixVersion || undefined, as });
  const readiness = assessReadiness(graph);
  if (readiness.verdict === 'NO_DATA') throw new jira.UserError('There are no safety items in scope to baseline.');
  const me = await jira.getMyself();
  const impls = [...graph.nodes.values()].filter((n) => n.level === LEVELS.IMPLEMENTATION).slice(0, 150);
  const signOffs = (
    await runPool(
      impls.map((n) => async () => {
        const recs = await getImpactRecords(n.key);
        const last = withStaleness(recs[recs.length - 1], threadDigest(graph, n.key));
        return last ? { key: n.key, decision: last.decision, by: last.byName, at: last.at, stale: last.stale, seal: last.hash || null } : { key: n.key, decision: 'NONE' };
      }),
      8,
    )
  ).filter(Boolean);
  const items = [...graph.nodes.values()]
    .sort((a, b) => a.level - b.level || a.key.localeCompare(b.key, undefined, { numeric: true }))
    .map((n) => ({ key: n.key, level: LEVEL_SHORT[n.level], asil: n.asil || null, decomposed: !!n.decomposed, summary: n.summary, status: n.status, result: n.level === LEVELS.VERIFICATION ? testResult(n) : undefined }));
  const snapshot = {
    project: key,
    fixVersion: fixVersion || null,
    label: name,
    createdAt: new Date().toISOString(),
    createdBy: me.accountId || null,
    createdByName: me.displayName || null,
    verdict: readiness.verdict,
    verdictReason: readiness.verdictReason,
    score: readiness.score,
    scoreBreakdown: readiness.scoreBreakdown,
    blockers: readiness.blockers,
    majors: readiness.majors,
    verificationCoverage: readiness.verificationCoverage,
    tests: readiness.tests,
    matrix: traceMatrix(graph),
    findings: readiness.gaps.map((g) => ({ ruleId: g.ruleId, severity: g.severity, key: g.key, asil: g.asil, message: g.message, ref: g.ref })),
    items,
    signOffs,
    toolNote: TOOL_NOTE,
    truncated: false,
  };
  if (canonicalJson(snapshot).length > MAX_SNAPSHOT_CHARS) {
    // Keep every finding and sign-off; drop the per-item listing of code and tests first.
    snapshot.items = snapshot.items.filter((i) => i.level !== 'IMPL' && i.level !== 'TEST').slice(0, 400);
    snapshot.truncated = true;
  }
  if (canonicalJson(snapshot).length > MAX_SNAPSHOT_CHARS) {
    snapshot.items = snapshot.items.slice(0, 100);
    snapshot.findings = snapshot.findings.slice(0, 300);
  }
  if (graph.capped) snapshot.truncated = true;
  const index = (await kvs.get(baselineIndexKey(key))) || [];
  const prev = index[index.length - 1];
  const sealedSnapshot = { ...snapshot, prevBaselineHash: prev ? prev.contentHash : 'GENESIS' };
  const contentHash = sha256(canonicalJson(sealedSnapshot));
  const stamp = sealedSnapshot.createdAt.replace(/[^0-9]/g, '').slice(0, 17);
  const id = index.some((x) => x.id === stamp) ? `${stamp}-${index.length}` : stamp;
  await kvs.set(baselineKey(key, id), { ...sealedSnapshot, contentHash });
  const entry = { id, label: name, fixVersion: snapshot.fixVersion, createdAt: snapshot.createdAt, createdByName: snapshot.createdByName, verdict: snapshot.verdict, score: snapshot.score, blockers: snapshot.blockers, items: items.length, contentHash, confluenceUrl: null };
  await kvs.set(baselineIndexKey(key), [...index, entry].slice(-MAX_BASELINES));
  return entry;
}

/** A stored baseline with its seal re-verified. */
export async function getBaseline({ projectKey, id }) {
  const key = jira.normaliseProjectKey(projectKey);
  const stored = await kvs.get(baselineKey(key, String(id)));
  if (!stored) throw new jira.UserError('That baseline no longer exists.');
  const { contentHash, ...body } = stored;
  return { ...stored, sealIntact: sha256(canonicalJson(body)) === contentHash };
}

export async function listBaselines({ projectKey }) {
  const key = jira.normaliseProjectKey(projectKey);
  const [baselines, conf] = await Promise.all([kvs.get(baselineIndexKey(key)), confluence.probe()]);
  return { projectKey: key, baselines: [...(baselines || [])].reverse(), confluence: conf, toolNote: TOOL_NOTE };
}

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const table = (head, rows) =>
  `<table><tbody><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

/** Confluence storage-format document of a baseline (an auditor-friendly frozen record). */
export function baselineStorageHtml(b) {
  const status = b.verdict === 'READY' ? 'Green' : b.verdict === 'CONDITIONAL' ? 'Yellow' : 'Red';
  const lozenge = `<ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">${status}</ac:parameter><ac:parameter ac:name="title">${esc(b.verdict.replace('_', ' '))}</ac:parameter></ac:structured-macro>`;
  return [
    `<p>${lozenge} ${esc(b.verdictReason)}</p>`,
    `<p><strong>Project:</strong> ${esc(b.project)}${b.fixVersion ? ` · <strong>Release:</strong> ${esc(b.fixVersion)}` : ''} · <strong>Frozen:</strong> ${esc(b.createdAt)} by ${esc(b.createdByName || 'unknown')}</p>`,
    `<p><strong>Seal (SHA-256):</strong> <code>${esc(b.contentHash)}</code><br/><strong>Previous baseline:</strong> <code>${esc(b.prevBaselineHash)}</code></p>`,
    '<h2>Summary</h2>',
    table(['Blocking findings', 'Major findings', 'Requirements verified', 'Tests passed / failed / suspect / pending', 'Traceability health'], [[b.blockers, b.majors, `${b.verificationCoverage}%`, `${b.tests.passed} / ${b.tests.failed} / ${b.tests.suspect} / ${b.tests.pending}`, `${b.score}/100`]]),
    '<h2>How the health score is calculated</h2>',
    table(['ASIL', 'Weight', 'Items', 'Clean', 'Major only', 'Blocked', 'Earned / possible'], b.scoreBreakdown.rows.map((r) => [r.asil, r.weight, r.items, r.clean, r.majorOnly, r.blocked, `${r.earned} / ${r.possible}`])),
    `<p>Weighted coverage ${esc(b.scoreBreakdown.weightedCoverage)}% minus ${esc(b.scoreBreakdown.blockerPenalty)} (3 per blocker, max 30) = ${esc(b.score)}. The verdict is set by open findings, not by this number.</p>`,
    '<h2>Traceability by safety goal</h2>',
    table(['Safety goal', 'ASIL', 'Hazards', 'Requirements', 'Implementation', 'Tests (pass/fail/suspect)', 'Verified'], b.matrix.map((m) => [`${m.key} ${m.summary}`, m.asil || '-', m.hazards.join(', '), m.requirements, m.implementations, `${m.tests} (${m.passedTests}/${m.failedTests}/${m.suspectTests})`, `${m.coverage}%`])),
    `<h2>Open findings (${b.findings.length})</h2>`,
    table(['Severity', 'Rule', 'Item', 'ASIL', 'Finding', 'ISO 26262 reference'], b.findings.map((f) => [f.severity, f.ruleId, f.key, f.asil, f.message, f.ref])),
    '<h2>Change impact sign-offs</h2>',
    table(['Implementation', 'Decision', 'By', 'When', 'Seal'], b.signOffs.map((s) => [s.key, s.decision === 'NONE' ? 'none recorded' : `${s.decision.replace(/_/g, ' ')}${s.stale ? ' (STALE: thread changed since)' : ''}`, s.by || '', s.at ? s.at.slice(0, 16) : '', s.seal ? `${s.seal.slice(0, 16)}…` : ''])),
    `<h2>Items in scope (${b.items.length}${b.truncated ? ', truncated' : ''})</h2>`,
    table(['Key', 'Level', 'ASIL', 'Summary', 'Status / result'], b.items.map((i) => [i.key, i.level, i.asil ? (i.decomposed ? `${i.asil} (decomposed)` : i.asil) : '-', i.summary, i.result || i.status])),
    `<p><em>${esc(b.toolNote)}</em></p>`,
  ].join('\n');
}

/** Publishes a baseline as a Confluence page and remembers the link. */
export async function publishBaseline({ projectKey, id, spaceId }) {
  const key = jira.normaliseProjectKey(projectKey);
  if (!spaceId) throw new jira.UserError('Choose a Confluence space.');
  const b = await getBaseline({ projectKey: key, id });
  if (!b.sealIntact) throw new jira.UserError('This baseline failed its integrity check and will not be published.');
  const title = `Safety case baseline: ${b.project}${b.fixVersion ? ` ${b.fixVersion}` : ''} · ${b.label} (${b.createdAt.slice(0, 16).replace('T', ' ')})`;
  let page;
  try {
    page = await confluence.createPage({ spaceId, title, storageHtml: baselineStorageHtml(b) });
  } catch (e) {
    throw new jira.UserError(String((e && e.message) || e));
  }
  const index = (await kvs.get(baselineIndexKey(key))) || [];
  await kvs.set(
    baselineIndexKey(key),
    index.map((x) => (x.id === String(id) ? { ...x, confluenceUrl: page.url } : x)),
  );
  return { url: page.url, title };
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
export async function classifyIssue({ issueKey, level, asil, traceTo, decomposed = undefined, as = 'user' }) {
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
  const lower = current.map((c) => c.toLowerCase());
  const add = [levelLabel, ...(asilCode ? [`asil-${asilCode.toLowerCase()}`] : []), ...(decomposed === true ? ['asil-decomposed'] : [])].filter((l) => !lower.includes(l));
  if (decomposed === false) remove.push(...current.filter((l) => l.toLowerCase() === 'asil-decomposed'));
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
