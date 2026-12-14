import { kvs } from '@forge/kvs';
import * as jira from './jira';
import * as safety from './safety';
import { getDevelopmentEvidence } from './teamworkGraph';
import { buildExplorerGraph } from '../domain/graphExplorer';
import { buildLiveChangeImpact } from '../domain/changeImpact';
import { evaluateEvidenceFreshness, EVIDENCE_STATUS } from '../domain/evidenceFreshness';
import { buildStarterGsn, evaluateGsnDynamics, generateGsnProposals } from '../domain/gsn';

const evidenceKey = (projectKey) => `evidence:${projectKey}`;
const gsnKey = (projectKey) => `gsn:${projectKey}`;
const twinKey = (projectKey) => `twin:${projectKey}`;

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
  const [readiness, graph, evidenceHistory, savedGsn, twinScenarios] = await Promise.all([
    safety.projectReadiness({ projectKey: key, fixVersion, as }),
    jira.loadGraph({ projectKey: key, fixVersion: fixVersion || undefined, as }),
    kvs.get(evidenceKey(key)).catch(() => []),
    kvs.get(gsnKey(key)).catch(() => null),
    kvs.get(twinKey(key)).catch(() => []),
  ]);

  const signOffsByKey = await getSignOffsMap(graph);
  const freshness = evaluateEvidenceFreshness(graph, evidenceHistory || [], signOffsByKey, {});

  const baseGsn = savedGsn || buildStarterGsn(graph, key);
  const gsn = evaluateGsnDynamics(baseGsn, graph, freshness);
  const gsnProposals = generateGsnProposals(gsn, graph, freshness);

  const explorer = buildExplorerGraph(graph, readiness.gaps, gsn.nodes || []);

  return {
    readiness,
    explorer,
    freshness,
    gsn,
    gsnProposals,
    twinScenarios: twinScenarios || [],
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
  const [graph, evidenceHistory, savedGsn] = await Promise.all([
    jira.loadGraph({ projectKey: pKey, extraKeys: [key], as }),
    kvs.get(evidenceKey(pKey)).catch(() => []),
    kvs.get(gsnKey(pKey)).catch(() => null),
  ]);

  const signOffsByKey = await getSignOffsMap(graph);
  const freshness = evaluateEvidenceFreshness(graph, evidenceHistory || [], signOffsByKey, {});
  const gsn = savedGsn ? evaluateGsnDynamics(savedGsn, graph, freshness) : null;
  const impactData = buildLiveChangeImpact(graph, key, freshness.items, gsn);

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
