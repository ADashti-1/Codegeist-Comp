'use strict';

const { LEVELS, findGaps } = require('./model');

const GSN_TYPES = {
  GOAL: 'GOAL',
  STRATEGY: 'STRATEGY',
  CONTEXT: 'CONTEXT',
  ASSUMPTION: 'ASSUMPTION',
  JUSTIFICATION: 'JUSTIFICATION',
  SOLUTION: 'SOLUTION',
  DEFEATER: 'DEFEATER',
};

/**
 * Builds an editable starter GSN safety-case document grounded in the
 * project's actual Jira Safety Goals, Requirements, and Verification Tests.
 */
function buildStarterGsn(graph, projectKey) {
  const nodes = [];
  const edges = [];

  const goals = [...graph.nodes.values()].filter((n) => n.level === LEVELS.SAFETY_GOAL);
  const tests = [...graph.nodes.values()].filter((n) => n.level === LEVELS.VERIFICATION);

  const rootId = 'G1';
  nodes.push({
    id: rootId,
    type: GSN_TYPES.GOAL,
    title: `${projectKey} System is acceptably safe for release`,
    description: 'Top-level ISO 26262 safety case claim grounded in Jira traceability.',
    jiraKeys: goals.map((g) => g.key),
    evidenceIds: [],
    x: 420,
    y: 40,
    collapsed: false,
  });

  nodes.push({
    id: 'C1',
    type: GSN_TYPES.CONTEXT,
    title: 'ISO 26262-6 / -8 Functional Safety Scope',
    description: 'Scope defined by fusa-* labelled Jira items and Teamwork Graph links.',
    jiraKeys: [],
    evidenceIds: [],
    x: 740,
    y: 40,
  });
  edges.push({ id: 'G1->C1', source: 'G1', target: 'C1', kind: 'inContextOf' });

  nodes.push({
    id: 'S1',
    type: GSN_TYPES.STRATEGY,
    title: 'Argument over each Safety Goal & Verification Evidence',
    description: 'Decompose top safety claim by HARA Safety Goals and trace to HIL/unit tests.',
    jiraKeys: [],
    evidenceIds: [],
    x: 420,
    y: 170,
  });
  edges.push({ id: 'G1->S1', source: 'G1', target: 'S1', kind: 'supportedBy' });

  goals.forEach((g, idx) => {
    const gid = `G-${g.key}`;
    const gx = 160 + idx * 320;
    nodes.push({
      id: gid,
      type: GSN_TYPES.GOAL,
      title: `${g.key}: ${g.summary}`,
      description: `Safety Goal [ASIL ${g.asil || '?'}]`,
      jiraKeys: [g.key],
      evidenceIds: [],
      x: gx,
      y: 310,
      collapsed: false,
    });
    edges.push({ id: `S1->${gid}`, source: 'S1', target: gid, kind: 'supportedBy' });

    const linkedTests = tests.filter((t) => {
      // Attach tests that share the same safety goal thread
      return [...(graph.parents.get(t.key) || [])].length > 0;
    });
    const t = linkedTests[idx];
    if (t) {
      const sid = `Sn-${t.key}`;
      nodes.push({
        id: sid,
        type: GSN_TYPES.SOLUTION,
        title: `${t.key}: ${t.summary}`,
        description: `Jira Verification Evidence (${t.status})`,
        jiraKeys: [t.key],
        evidenceIds: [`EV:${t.key}`],
        x: gx,
        y: 450,
      });
      edges.push({ id: `${gid}->${sid}`, source: gid, target: sid, kind: 'supportedBy' });
    }
  });

  if (goals.length === 0) {
    nodes.push({
      id: 'A1',
      type: GSN_TYPES.ASSUMPTION,
      title: 'Demonstration skeleton (no Jira safety goals yet)',
      description: 'Load AEB demo data or label Jira issues with fusa-safety-goal to ground this argument.',
      jiraKeys: [],
      evidenceIds: [],
      x: 420,
      y: 310,
    });
    edges.push({ id: 'S1->A1', source: 'S1', target: 'A1', kind: 'inContextOf' });
  }

  return {
    projectKey,
    updatedAt: new Date().toISOString(),
    nodes,
    edges,
  };
}

/**
 * Evaluates dynamic GSN status against live Jira traceability and evidence freshness.
 */
function evaluateGsnDynamics(gsnDoc, graph, freshnessReport) {
  const gaps = findGaps(graph);
  const gapKeys = new Set(gaps.filter((g) => g.severity === 'blocker').map((g) => g.key));
  const evById = new Map(((freshnessReport && freshnessReport.items) || []).map((e) => [e.id, e]));
  const evByTest = new Map(((freshnessReport && freshnessReport.items) || []).filter((e) => e.testKey).map((e) => [e.testKey, e]));

  const evaluatedNodes = (gsnDoc.nodes || []).map((n) => {
    let dynamicStatus = 'CURRENT';
    const reasons = [];

    for (const evId of n.evidenceIds || []) {
      const ev = evById.get(evId);
      if (ev) {
        if (ev.freshnessStatus === 'FAILED') {
          dynamicStatus = 'EVIDENCE_FAILED';
          reasons.push(`Evidence ${ev.testKey} FAILED`);
        } else if (ev.freshnessStatus === 'REASSESSMENT_REQUIRED' || ev.freshnessStatus === 'POTENTIALLY_STALE') {
          if (dynamicStatus !== 'EVIDENCE_FAILED') dynamicStatus = 'REASSESSMENT_REQUIRED';
          reasons.push(`Evidence ${ev.testKey} is ${ev.freshnessStatus}`);
        }
      }
    }

    for (const jk of n.jiraKeys || []) {
      if (!graph.nodes.has(jk)) {
        dynamicStatus = 'TRACEABILITY_LOST';
        reasons.push(`Referenced Jira issue ${jk} not found in safety scope`);
      } else {
        const jNode = graph.nodes.get(jk);
        if (jNode.testFailed) {
          dynamicStatus = 'EVIDENCE_FAILED';
          reasons.push(`Linked test ${jk} FAILED`);
        } else if (gapKeys.has(jk) && dynamicStatus === 'CURRENT') {
          dynamicStatus = 'TRACEABILITY_LOST';
          reasons.push(`${jk} has blocking traceability gap`);
        }
        const ev = evByTest.get(jk);
        if (ev && (ev.freshnessStatus === 'REASSESSMENT_REQUIRED' || ev.freshnessStatus === 'POTENTIALLY_STALE') && dynamicStatus === 'CURRENT') {
          dynamicStatus = 'REASSESSMENT_REQUIRED';
          reasons.push(`${jk} requires reassessment`);
        }
      }
    }

    let livingEvidenceState = 'AVAILABLE';
    if (dynamicStatus === 'EVIDENCE_FAILED' || dynamicStatus === 'TRACEABILITY_LOST') {
      livingEvidenceState = (n.evidenceIds || []).length === 0 && (n.jiraKeys || []).length === 0 ? 'MISSING' : 'POTENTIALLY_INVALIDATED';
    } else if (dynamicStatus === 'REASSESSMENT_REQUIRED') {
      livingEvidenceState = 'OUTDATED';
    } else if ((n.evidenceIds || []).length === 0 && n.type === GSN_TYPES.SOLUTION) {
      livingEvidenceState = 'MISSING';
    }

    return {
      ...n,
      dynamicStatus,
      livingEvidenceState,
      dynamicReasons: reasons,
    };
  });

  return {
    ...gsnDoc,
    sufficiencyNote: 'A Jira relationship alone does not prove evidence sufficiency; independent review and current verification results are required.',
    nodes: evaluatedNodes,
  };
}

/**
 * Generates deterministic Safety Assessor AI proposals for GSN gaps/weaknesses.
 * Clearly tagged as AI_PROPOSAL and requires engineer approval before acceptance.
 */
function generateGsnProposals(gsnDoc, graph, freshnessReport) {
  const proposals = [];
  const existingJiraRefs = new Set((gsnDoc.nodes || []).flatMap((n) => n.jiraKeys || []));

  // 1. Missing claims for Jira Safety Goals not in GSN
  for (const n of graph.nodes.values()) {
    if (n.level === LEVELS.SAFETY_GOAL && !existingJiraRefs.has(n.key)) {
      proposals.push({
        id: `PROP:CLAIM:${n.key}`,
        proposalType: 'MISSING_CLAIM',
        source: 'AI_PROPOSAL',
        title: `Add Goal claim for ${n.key}`,
        rationale: `Safety Goal ${n.key} (${n.summary}) is in Jira but not yet represented in the GSN argument.`,
        suggestedNode: {
          id: `G-${n.key}`,
          type: GSN_TYPES.GOAL,
          title: `${n.key}: ${n.summary}`,
          description: `Proposed by Safety Assessor for ASIL ${n.asil || '?'}`,
          jiraKeys: [n.key],
          evidenceIds: [],
          x: 260,
          y: 340,
        },
        suggestedParentId: 'S1',
      });
    }
  }

  // 2. Unsupported Goals (no outgoing supportedBy edge)
  const supportedSources = new Set((gsnDoc.edges || []).filter((e) => e.kind === 'supportedBy').map((e) => e.source));
  for (const n of gsnDoc.nodes || []) {
    if (n.type === GSN_TYPES.GOAL && !supportedSources.has(n.id)) {
      proposals.push({
        id: `PROP:UNSUP:${n.id}`,
        proposalType: 'UNSUPPORTED_ARGUMENT',
        source: 'AI_PROPOSAL',
        title: `Goal ${n.id} has no supporting sub-goal or solution`,
        rationale: `GSN Goal "${n.title}" is currently a leaf node without supporting evidence.`,
        suggestedNode: {
          id: `Sn-${n.id}`,
          type: GSN_TYPES.SOLUTION,
          title: `Verification evidence for ${n.id}`,
          description: 'Attach a Jira fusa-test or Teamwork Graph artifact.',
          jiraKeys: n.jiraKeys || [],
          evidenceIds: [],
          x: (n.x || 300) + 40,
          y: (n.y || 200) + 140,
        },
        suggestedParentId: n.id,
      });
    }
  }

  // 3. Defeater proposal for failed evidence
  for (const ev of (freshnessReport && freshnessReport.items) || []) {
    if (ev.freshnessStatus === 'FAILED') {
      proposals.push({
        id: `PROP:DEF:${ev.testKey}`,
        proposalType: 'POTENTIAL_WEAKNESS',
        source: 'AI_PROPOSAL',
        title: `Add Defeater for failed test ${ev.testKey}`,
        rationale: `Test ${ev.testKey} failed; document a GSN Defeater until resolved.`,
        suggestedNode: {
          id: `D-${ev.testKey}`,
          type: GSN_TYPES.DEFEATER,
          title: `Defeater: ${ev.testKey} failed`,
          description: ev.freshnessReason,
          jiraKeys: [ev.testKey],
          evidenceIds: [ev.id],
          x: 620,
          y: 440,
        },
        suggestedParentId: 'G1',
      });
    }
  }

  return proposals;
}

function exportGsnMarkdown(gsnDoc) {
  const lines = [
    `# SafetyThread GSN Safety Case — ${gsnDoc.projectKey}`,
    '',
    `Updated: ${gsnDoc.updatedAt || new Date().toISOString()}`,
    '',
    '## Argument Elements',
    '',
    ...(gsnDoc.nodes || []).map(
      (n) =>
        `- **[${n.type}] ${n.id}**: ${n.title} *(Status: ${n.dynamicStatus || 'CURRENT'})*${
          n.jiraKeys && n.jiraKeys.length ? ` — Jira: ${n.jiraKeys.join(', ')}` : ''
        }`,
    ),
  ];
  return lines.join('\n');
}

module.exports = {
  GSN_TYPES,
  buildStarterGsn,
  evaluateGsnDynamics,
  generateGsnProposals,
  exportGsnMarkdown,
};
