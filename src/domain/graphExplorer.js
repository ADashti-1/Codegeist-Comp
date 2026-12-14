'use strict';

const { LEVELS, LEVEL_NAMES, findGaps } = require('./model');

const NODE_TYPES = {
  HAZARD: 'hazard',
  SAFETY_GOAL: 'safety_goal',
  FSR: 'fsr',
  TSR: 'tsr',
  IMPLEMENTATION: 'implementation',
  TEST_CASE: 'test_case',
  VERIFICATION_RESULT: 'verification_result',
  SAFETY_CASE_CLAIM: 'safety_case_claim',
};

const LEVEL_TO_NODE_TYPE = {
  [LEVELS.HAZARD]: NODE_TYPES.HAZARD,
  [LEVELS.SAFETY_GOAL]: NODE_TYPES.SAFETY_GOAL,
  [LEVELS.FSR]: NODE_TYPES.FSR,
  [LEVELS.TSR]: NODE_TYPES.TSR,
  [LEVELS.IMPLEMENTATION]: NODE_TYPES.IMPLEMENTATION,
  [LEVELS.VERIFICATION]: NODE_TYPES.TEST_CASE,
};

const TYPE_COLUMN = {
  [NODE_TYPES.HAZARD]: 0,
  [NODE_TYPES.SAFETY_GOAL]: 1,
  [NODE_TYPES.FSR]: 2,
  [NODE_TYPES.TSR]: 3,
  [NODE_TYPES.IMPLEMENTATION]: 4,
  [NODE_TYPES.TEST_CASE]: 5,
  [NODE_TYPES.VERIFICATION_RESULT]: 6,
  [NODE_TYPES.SAFETY_CASE_CLAIM]: 7,
};

const TYPE_TO_STAGE = {
  [NODE_TYPES.HAZARD]: 'Concept',
  [NODE_TYPES.SAFETY_GOAL]: 'Concept',
  [NODE_TYPES.FSR]: 'System',
  [NODE_TYPES.TSR]: 'Software',
  [NODE_TYPES.IMPLEMENTATION]: 'Software',
  [NODE_TYPES.TEST_CASE]: 'Verification',
  [NODE_TYPES.VERIFICATION_RESULT]: 'Verification',
  [NODE_TYPES.SAFETY_CASE_CLAIM]: 'Safety Case',
};

const MISSING_CHILD_SPEC = {
  'HAZ-001': { targetType: NODE_TYPES.SAFETY_GOAL, label: 'Missing Safety Goal' },
  'SG-002': { targetType: NODE_TYPES.FSR, label: 'Missing FSR' },
  'FSR-001': { targetType: NODE_TYPES.TSR, label: 'Missing TSR / Impl' },
  'TSR-001': { targetType: NODE_TYPES.IMPLEMENTATION, label: 'Missing Implementation' },
  'VER-001': { targetType: NODE_TYPES.TEST_CASE, label: 'Missing Test Case' },
  'IMPL-001': { targetType: NODE_TYPES.TSR, label: 'Missing Upstream Req', reverse: true },
};

/**
 * Builds the interactive Safety Graph Explorer model from a Jira traceability graph.
 * Clearly differentiates:
 *  - 'jira': authoritative Jira issue links
 *  - 'inferred': SafetyThread-inferred relationships (e.g. test -> verification result, transitive req -> test)
 *  - 'missing': missing relationships detected by ISO 26262 gap rules
 */
function buildExplorerGraph(graph, gaps = null, gsnClaims = []) {
  const safeGaps = Array.isArray(gaps) ? gaps : findGaps(graph);
  const nodes = [];
  const edges = [];
  const edgeKeys = new Set();

  const addEdge = (source, target, relationType, label) => {
    const id = `${source}->${target}:${relationType}`;
    if (edgeKeys.has(id)) return;
    edgeKeys.add(id);
    edges.push({
      id,
      source,
      target,
      relationType,
      inferred: relationType === 'inferred',
      missing: relationType === 'missing',
      label:
        label ||
        (relationType === 'jira'
          ? 'Jira Issue Link'
          : relationType === 'inferred'
            ? 'Inferred by SafetyThread'
            : 'Missing Relationship'),
    });
  };

  // 1. Real Jira nodes
  for (const n of graph.nodes.values()) {
    const nodeType = LEVEL_TO_NODE_TYPE[n.level] || NODE_TYPES.IMPLEMENTATION;
    nodes.push({
      id: n.key,
      key: n.key,
      summary: n.summary,
      nodeType,
      lifecycleStage: TYPE_TO_STAGE[nodeType] || 'Software',
      levelName: LEVEL_NAMES[n.level] || 'Implementation',
      asil: n.asil || 'n/a',
      status: n.status || 'Unknown',
      statusCategory: n.statusCategory || 'new',
      issueType: n.issueType || 'Issue',
      labels: n.labels || [],
      testFailed: !!n.testFailed,
      inferred: false,
      isMissing: false,
      isVirtual: false,
    });
  }

  // 2. Authoritative Jira edges (parent -> child)
  for (const [parentKey, children] of graph.children.entries()) {
    for (const childKey of children) {
      addEdge(parentKey, childKey, 'jira', 'Jira Issue Link');
    }
  }

  // 3. Synthetic Verification Result nodes (clearly marked inferred)
  for (const n of graph.nodes.values()) {
    if (n.level !== LEVELS.VERIFICATION) continue;
    const vrId = `VR:${n.key}`;
    const result = n.testFailed ? 'FAILED' : n.statusCategory === 'done' ? 'PASSED' : 'PENDING';
    nodes.push({
      id: vrId,
      key: vrId,
      jiraKey: n.key,
      summary: `Verification ${result}: ${n.summary}`,
      nodeType: NODE_TYPES.VERIFICATION_RESULT,
      lifecycleStage: 'Verification',
      levelName: 'Verification Result',
      asil: n.asil || 'n/a',
      status: result,
      statusCategory: n.testFailed ? 'new' : n.statusCategory,
      issueType: 'Verification Result',
      labels: [],
      testFailed: !!n.testFailed,
      inferred: true,
      isMissing: false,
      isVirtual: true,
    });
    addEdge(n.key, vrId, 'inferred', 'Inferred by SafetyThread (Test Execution)');
  }

  // 4. Safety Case Claim nodes from GSN
  for (const c of gsnClaims || []) {
    if (!c || !c.id) continue;
    const claimId = `CLAIM:${c.id}`;
    nodes.push({
      id: claimId,
      key: c.id,
      summary: c.title || c.description || c.id,
      nodeType: NODE_TYPES.SAFETY_CASE_CLAIM,
      lifecycleStage: 'Safety Case',
      levelName: 'Safety Case Claim',
      asil: c.asil || 'n/a',
      status: c.dynamicStatus || 'CURRENT',
      statusCategory: c.dynamicStatus === 'DEFEATED' || c.dynamicStatus === 'EVIDENCE_FAILED' ? 'new' : 'done',
      issueType: `GSN ${c.type || 'GOAL'}`,
      labels: [],
      inferred: true,
      isMissing: false,
      isVirtual: true,
    });
    for (const jk of c.jiraKeys || []) {
      if (graph.nodes.has(jk)) {
        addEdge(jk, claimId, 'inferred', 'Inferred by SafetyThread (GSN Reference)');
      }
    }
  }

  // 5. Missing relationship indicators from ISO 26262 gaps
  for (const g of safeGaps) {
    const spec = MISSING_CHILD_SPEC[g.ruleId];
    if (!spec || !graph.nodes.has(g.key)) continue;
    const missingId = `MISSING:${g.ruleId}:${g.key}`;
    nodes.push({
      id: missingId,
      key: g.ruleId,
      summary: `${spec.label} (${g.key})`,
      nodeType: spec.targetType,
      lifecycleStage: TYPE_TO_STAGE[spec.targetType] || 'Software',
      levelName: spec.label,
      asil: g.asil || 'n/a',
      status: 'MISSING',
      statusCategory: 'new',
      issueType: 'Missing Link',
      labels: [],
      inferred: false,
      isMissing: true,
      isVirtual: true,
      gap: g,
    });
    if (spec.reverse) {
      addEdge(missingId, g.key, 'missing', `Missing: ${g.ruleId}`);
    } else {
      addEdge(g.key, missingId, 'missing', `Missing: ${g.ruleId}`);
    }
  }

  // 6. Deterministic layered layout by column
  const colBuckets = new Map();
  for (const node of nodes) {
    const col = TYPE_COLUMN[node.nodeType] ?? 4;
    if (!colBuckets.has(col)) colBuckets.set(col, []);
    colBuckets.get(col).push(node);
  }

  const COL_X_GAP = 250;
  const ROW_Y_GAP = 108;
  const PAD_X = 60;
  const PAD_Y = 70;

  for (const [col, bucket] of colBuckets.entries()) {
    bucket.sort((a, b) => a.id.localeCompare(b.id));
    bucket.forEach((node, idx) => {
      node.x = PAD_X + col * COL_X_GAP;
      node.y = PAD_Y + idx * ROW_Y_GAP;
    });
  }

  return {
    nodes,
    edges,
    stats: {
      totalNodes: nodes.length,
      jiraNodes: nodes.filter((n) => !n.isVirtual).length,
      virtualNodes: nodes.filter((n) => n.isVirtual && !n.isMissing).length,
      missingNodes: nodes.filter((n) => n.isMissing).length,
      jiraEdges: edges.filter((e) => e.relationType === 'jira').length,
      inferredEdges: edges.filter((e) => e.relationType === 'inferred').length,
      missingEdges: edges.filter((e) => e.relationType === 'missing').length,
    },
  };
}

/**
 * Computes all upstream and downstream node IDs reachable from `startId`.
 */
function getUpstreamDownstream(edges, startId) {
  const forward = new Map();
  const backward = new Map();
  for (const e of edges) {
    if (!forward.has(e.source)) forward.set(e.source, []);
    forward.get(e.source).push(e.target);
    if (!backward.has(e.target)) backward.set(e.target, []);
    backward.get(e.target).push(e.source);
  }

  const walkIds = (adj) => {
    const seen = new Set();
    const stack = [...(adj.get(startId) || [])];
    while (stack.length) {
      const id = stack.pop();
      if (seen.has(id) || id === startId) continue;
      seen.add(id);
      for (const nx of adj.get(id) || []) stack.push(nx);
    }
    return seen;
  };

  return {
    upstreamIds: walkIds(backward),
    downstreamIds: walkIds(forward),
  };
}

module.exports = {
  NODE_TYPES,
  buildExplorerGraph,
  getUpstreamDownstream,
};
