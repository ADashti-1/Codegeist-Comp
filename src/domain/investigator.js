'use strict';

const { LEVELS, LEVEL_NAMES, ASIL_RANK, REVIEW_POLICY, analyzeImpact, threadFor } = require('./model');

/**
 * Builds tailored, multi-option engineering resolution proposals for a finding.
 * Each option includes effort, dependencies, risks, disadvantages, verification,
 * evidence, independence requirements, and whether it is preferred.
 */
function buildResolutionOptions(finding, node, impact) {
  const key = finding.key;
  const asil = finding.asil || (impact && impact.highestAsil) || 'QM';
  const needsIndep = asil === 'C' || asil === 'D';

  switch (finding.ruleId) {
    case 'VER-001':
      return [
        {
          id: `OPT-${key}-VER-1`,
          title: 'Create & execute linked HIL/unit verification test',
          description: `Create a new fusa-test issue linked to ${key}, specify pass/fail criteria for ASIL ${asil}, and execute verification.`,
          whyItResolves: `Directly satisfies ISO 26262-6 Clause 9/10 traceability from requirement ${key} to an executed verification test.`,
          expectedEffort: needsIndep ? '4–8h (test authoring + independent review)' : '2–4h',
          dependencies: [`Requirement ${key} specification must be frozen`],
          risks: ['Test may reveal implementation defects requiring rework'],
          disadvantages: ['Requires test bench / HIL slot scheduling'],
          requiredVerification: 'Execute new test case and record PASSED result with build/commit reference.',
          requiredEvidence: 'Test execution log, coverage report, and reviewer sign-off.',
          independentReviewRequired: needsIndep,
          isPreferred: true,
          preferredRationale: 'Directly closes the verification gap with authoritative Jira traceability.',
          quickFixActionType: 'CREATE_VERIFICATION_TASK',
        },
        {
          id: `OPT-${key}-VER-2`,
          title: 'Link an existing verification test',
          description: `Link an already-executed fusa-test issue in Jira to ${key} if verification was performed under another ticket.`,
          whyItResolves: 'Establishes the missing Jira link without duplicating test artifacts.',
          expectedEffort: '0.5–1h',
          dependencies: ['Existing test must explicitly cover all acceptance criteria of ' + key],
          risks: ['Existing test scope may only partially cover ' + key],
          disadvantages: ['Requires scope audit to confirm coverage'],
          requiredVerification: 'Audit existing test steps against ' + key + ' requirements.',
          requiredEvidence: 'Updated Jira link + coverage confirmation comment.',
          independentReviewRequired: needsIndep,
          isPreferred: false,
          preferredRationale: null,
          quickFixActionType: 'ADD_JIRA_LINK',
        },
      ];

    case 'VER-002':
      return [
        {
          id: `OPT-${key}-FAIL-1`,
          title: 'Fix defect & execute regression verification',
          description: `Investigate failure on ${key}, patch the upstream implementation, and run a full regression test.`,
          whyItResolves: 'Eliminates the root cause of the failed test and restores valid verification evidence.',
          expectedEffort: '6–16h',
          dependencies: ['Root cause reproduction on target hardware/SIL'],
          risks: ['Fix may introduce side effects in sibling components'],
          disadvantages: ['Blocks release until regression passes'],
          requiredVerification: 'Full regression suite + targeted failure scenario re-run.',
          requiredEvidence: 'Updated test execution ID, commit/PR reference, and independent review.',
          independentReviewRequired: needsIndep,
          isPreferred: true,
          preferredRationale: 'Only option that genuinely resolves a failed safety test.',
          quickFixActionType: 'CREATE_REGRESSION_TASK',
        },
        {
          id: `OPT-${key}-FAIL-2`,
          title: 'Flag affected tests & schedule formal reassessment',
          description: `Flag ${key} and linked tests for formal safety reassessment and assign an independent reviewer.`,
          whyItResolves: 'Contains blast radius and documents formal engineering triage before code changes.',
          expectedEffort: '1–2h',
          dependencies: ['Safety assessor availability'],
          risks: ['Does not fix the underlying failure by itself'],
          disadvantages: ['Adds a governance step before remediation'],
          requiredVerification: 'Formal reassessment record.',
          requiredEvidence: 'Reassessment decision logged in SafetyThread.',
          independentReviewRequired: true,
          isPreferred: false,
          preferredRationale: null,
          quickFixActionType: 'FLAG_AFFECTED_TESTS',
        },
      ];

    case 'ASIL-001':
      return [
        {
          id: `OPT-${key}-ASIL-1`,
          title: `Raise ${key} ASIL to match parent`,
          description: `Update ${key} label to match its parent ASIL so integrity requirements are preserved.`,
          whyItResolves: 'Eliminates the unexplained ASIL downgrade per ISO 26262-9.',
          expectedEffort: '0.5–2h (plus any additional verification rigour)',
          dependencies: ['Confirm implementation meets higher ASIL coding/testing standards'],
          risks: ['Higher ASIL may require additional MC/DC or independence'],
          disadvantages: ['Increases verification rigour for ' + key],
          requiredVerification: 'Verify existing tests meet the raised ASIL rigour.',
          requiredEvidence: 'Updated ASIL label and review confirmation.',
          independentReviewRequired: needsIndep,
          isPreferred: true,
          preferredRationale: 'Safest default when decomposition has not been formally architected.',
          quickFixActionType: 'RAISE_ASIL_TO_PARENT',
        },
        {
          id: `OPT-${key}-ASIL-2`,
          title: 'Apply formal ASIL decomposition (ISO 26262-9 Cl. 5)',
          description: `Document architectural independence between redundant branches and apply asil-decomposed to ${key}.`,
          whyItResolves: 'Permits lower ASIL on redundant elements when independence & freedom from interference are proven.',
          expectedEffort: '4–12h',
          dependencies: ['At least 2 independent redundant child branches', 'Freedom from interference analysis'],
          risks: ['Common-cause failure may invalidate decomposition'],
          disadvantages: ['Requires rigorous FFI/DFA evidence'],
          requiredVerification: 'Dependent Failure Analysis (DFA) & independent assessment.',
          requiredEvidence: 'DFA report + independent safety assessor sign-off.',
          independentReviewRequired: true,
          isPreferred: false,
          preferredRationale: null,
          quickFixActionType: 'REQUEST_INDEPENDENT_REVIEW',
        },
      ];

    default:
      return [
        {
          id: `OPT-${key}-GEN-1`,
          title: `Apply deterministic fix for ${finding.ruleId}`,
          description: finding.fix || `Resolve ${finding.ruleId} on ${key} by creating or linking the missing safety artifact.`,
          whyItResolves: `Directly satisfies ${finding.ruleId} (${finding.message}).`,
          expectedEffort: '1–4h',
          dependencies: [`Review ${key} in Jira`],
          risks: ['Incomplete downstream coverage if linked artifact is a placeholder'],
          disadvantages: ['Requires engineer follow-up to populate full technical content'],
          requiredVerification: 'Verify traceability chain from Hazard to Test.',
          requiredEvidence: 'Linked Jira issue and updated traceability matrix.',
          independentReviewRequired: needsIndep,
          isPreferred: true,
          preferredRationale: 'Fastest path to restoring unbroken ISO 26262 traceability.',
          quickFixActionType: 'ADD_REMEDIATION_ACTION',
        },
        {
          id: `OPT-${key}-GEN-2`,
          title: 'Request independent safety review & schedule reassessment',
          description: `Assign an independent reviewer to evaluate ${key} and document the engineering decision.`,
          whyItResolves: 'Ensures human engineering judgment before modifying safety architecture.',
          expectedEffort: '1–2h',
          dependencies: ['Independent reviewer availability'],
          risks: ['Delays closure until review completes'],
          disadvantages: ['Does not automatically create missing links'],
          requiredVerification: 'Reviewer sign-off.',
          requiredEvidence: 'Signed review record.',
          independentReviewRequired: true,
          isPreferred: false,
          preferredRationale: null,
          quickFixActionType: 'REQUEST_INDEPENDENT_REVIEW',
        },
      ];
  }
}

/**
 * Multi-step AI Safety Investigator.
 * Examines a finding using connected Jira context, evidence freshness,
 * recurring patterns, and Teamwork Graph data.
 * Never fabricates evidence or project history.
 */
function investigateFinding({
  finding,
  graph,
  evidenceItems = [],
  gsnDoc = null,
  impactHistory = [],
  allFindings = [],
  devEvidence = null,
}) {
  if (!finding || !finding.key) {
    throw new Error('Finding with a valid issue key is required for investigation.');
  }

  const key = finding.key;
  const node = graph.nodes.get(key) || null;
  const impact = node ? analyzeImpact(graph, key) : null;
  const thread = node ? threadFor(graph, key) : null;

  const parentKeys = node ? [...(graph.parents.get(key) || [])] : [];
  const childKeys = node ? [...(graph.children.get(key) || [])] : [];

  const supportingIssues = [
    ...(node ? [node] : []),
    ...((impact && impact.upstream) || []),
    ...((impact && impact.downstream) || []),
  ]
    .filter((n, idx, arr) => n && arr.findIndex((x) => x.key === n.key) === idx)
    .map((n) => ({
      key: n.key,
      summary: n.summary,
      level: LEVEL_NAMES[n.level] || 'Implementation',
      asil: n.asil || 'n/a',
      status: n.status || 'Unknown',
    }));

  const affectedSafetyGoals = ((impact && impact.safetyGoals) || []).map((g) => ({
    key: g.key,
    summary: g.summary,
    asil: g.asil || 'n/a',
    status: g.status || 'Unknown',
  }));

  const affectedVerificationTests = ((impact && impact.reverification) || []).map((t) => ({
    key: t.key,
    summary: t.summary,
    result: t.result,
  }));

  const relatedEvidence = (evidenceItems || []).filter(
    (ev) => ev.testKey === key || (ev.requirementKeys || []).includes(key) || (ev.implementationKeys || []).includes(key),
  );

  const evidenceGaps = [];
  if (finding.ruleId === 'VER-001' || affectedVerificationTests.length === 0) {
    evidenceGaps.push(`No linked fusa-test verification artifact found for ${key}.`);
  }
  for (const ev of relatedEvidence) {
    if (ev.freshnessStatus !== 'CURRENT') {
      evidenceGaps.push(`Evidence ${ev.testKey || ev.id} is ${ev.freshnessStatus}: ${ev.freshnessReason || 'requires review'}.`);
    }
  }
  if (!devEvidence || (!devEvidence.pullRequests?.length && !devEvidence.commits?.length)) {
    evidenceGaps.push('No external GitHub/CI commit or PR evidence linked via Teamwork Graph.');
  }

  const recurringPatterns = (allFindings || [])
    .filter((f) => f.ruleId === finding.ruleId && f.key !== key)
    .slice(0, 6)
    .map((f) => ({ key: f.key, summary: f.summary, asil: f.asil, severity: f.severity }));

  const facts = [
    `Rule ${finding.ruleId} (${finding.severity.toUpperCase()}) triggered on ${key}: ${finding.message}`,
    node ? `${key} is at lifecycle level ${LEVEL_NAMES[node.level]} with status "${node.status}" and ASIL ${node.asil || 'n/a'}.` : `${key} is not currently in the loaded safety graph.`,
    `Connected Jira links: ${parentKeys.length} upstream (${parentKeys.join(', ') || 'none'}), ${childKeys.length} downstream (${childKeys.join(', ') || 'none'}).`,
  ];

  const inferences = [];
  if (recurringPatterns.length > 0) {
    inferences.push(`Recurring pattern: ${recurringPatterns.length} other item(s) share rule ${finding.ruleId} (${recurringPatterns.map((p) => p.key).join(', ')}).`);
  }
  if (affectedSafetyGoals.length > 0) {
    inferences.push(`Traceability gap affects ${affectedSafetyGoals.length} Safety Goal(s): ${affectedSafetyGoals.map((g) => g.key).join(', ')}.`);
  }

  const assumptions = [
    'Assumes Jira fusa-* labels and issue links accurately reflect the current engineering baseline.',
  ];

  const missingInformation = [];
  if (!node || !node.descriptionText) missingInformation.push(`Detailed technical description on ${key} is empty or not retrieved.`);
  if (!impactHistory || impactHistory.length === 0) missingInformation.push('No prior recorded change-impact sign-offs found in SafetyThread history.');
  if (!gsnDoc || !gsnDoc.nodes || gsnDoc.nodes.length === 0) missingInformation.push('No GSN safety case argument nodes linked.');

  const asil = finding.asil || (impact && impact.highestAsil) || 'QM';
  const urgency =
    finding.severity === 'blocker' && (asil === 'C' || asil === 'D')
      ? 'CRITICAL — Blocks ASIL C/D release gate'
      : finding.severity === 'blocker'
        ? 'HIGH — Release blocker'
        : 'MEDIUM — Engineering remediation required';

  const resolutionOptions = buildResolutionOptions(finding, node, impact);
  const reviewPolicy = REVIEW_POLICY[asil] || REVIEW_POLICY.QM;

  return {
    finding,
    investigatedAt: new Date().toISOString(),
    problemSummary: `${finding.ruleId} on ${key} (${LEVEL_NAMES[node ? node.level : LEVELS.IMPLEMENTATION]} · ASIL ${asil}): ${finding.message}`,
    rootCause: {
      summary: `Deterministic rule ${finding.ruleId} detected an incomplete or failed safety lifecycle link/state on ${key}.`,
      facts,
      inferences,
      assumptions,
      missingInformation,
    },
    supportingIssues,
    requirementRelationships: {
      upstream: parentKeys,
      downstream: childKeys,
      threadLevelsPresent: thread ? Object.keys(thread.byLevel).filter((k) => thread.byLevel[k].length > 0) : [],
    },
    affectedSafetyGoals,
    affectedVerificationTests,
    evidenceGaps,
    downstreamConsequences:
      affectedSafetyGoals.length > 0
        ? `Impacts ${affectedSafetyGoals.map((g) => `${g.key} (ASIL ${g.asil})`).join(', ')}; release readiness cannot be claimed until resolved.`
        : 'Isolated or missing upstream safety goal linkage; must be traced before release.',
    severityAndUrgency: {
      severity: finding.severity,
      asil,
      urgency,
      rationale: `ASIL ${asil} with severity ${finding.severity}; requires ${reviewPolicy.independence}.`,
    },
    confidenceAndUncertainty: {
      level: missingInformation.length <= 1 ? 'HIGH' : 'MODERATE',
      basis: 'Grounded in deterministic Jira graph traversal and ISO 26262 rule evaluation.',
      uncertainties: missingInformation,
    },
    resolutionOptions,
    requiredHumanDecisions: [
      'Select and approve a resolution option (or propose an engineering alternative).',
      `Confirm ${reviewPolicy.label} (${reviewPolicy.independence}).`,
    ],
    recurringPatterns,
  };
}

/**
 * Evaluates an engineer's alternative proposal, workaround, or added evidence
 * against known requirements and ASIL constraints. Never auto-approves.
 */
function reassessEngineerProposal({ investigation, finding, actionType, proposalText, additionalEvidence, graph }) {
  const asil = (finding && finding.asil) || 'QM';
  const text = String(proposalText || '').trim();
  const evidence = String(additionalEvidence || '').trim();
  const key = finding && finding.key;
  const node = key && graph ? graph.nodes.get(key) : null;

  const requirementChecks = [];
  const consequences = [];
  const outstandingUncertainties = [];
  const suggestedAdditionalVerification = [];

  if (text.length < 15 && actionType !== 'ACCEPT_OPTION') {
    outstandingUncertainties.push('Proposal rationale is brief; provide specific technical justification.');
  }
  if (asil === 'C' || asil === 'D') {
    requirementChecks.push(`ASIL ${asil} requires independent review (${REVIEW_POLICY[asil].independence}).`);
    suggestedAdditionalVerification.push('Independent safety assessor sign-off before closing finding.');
  }
  if (actionType === 'PROPOSE_WORKAROUND') {
    consequences.push('Workaround is temporary; a permanent remediation task must still be tracked.');
    suggestedAdditionalVerification.push('Regression test verifying workaround does not violate timing or fail-safe state.');
  }
  if (evidence) {
    requirementChecks.push(`Engineer supplied additional technical evidence reference: "${evidence.slice(0, 140)}".`);
  } else if (actionType === 'PROVIDE_EVIDENCE') {
    outstandingUncertainties.push('No evidence reference or test execution ID was provided.');
  }

  const technicalSuitability =
    actionType === 'REJECT_OPTION'
      ? 'REQUIRES_NEW_APPROACH'
      : outstandingUncertainties.length > 0
        ? 'CONDITIONALLY_SUITABLE_PENDING_DETAILS'
        : 'TECHNICALLY_PLAUSIBLE_REQUIRES_REVIEW';

  return {
    evaluatedAt: new Date().toISOString(),
    actionType,
    technicalSuitability,
    summary:
      node
        ? `Reassessed ${actionType} for ${key} (ASIL ${asil}): ${technicalSuitability.replace(/_/g, ' ').toLowerCase()}.`
        : `Reassessed ${actionType}: ${technicalSuitability.replace(/_/g, ' ').toLowerCase()}.`,
    requirementChecks,
    consequences,
    outstandingUncertainties,
    suggestedAdditionalVerification,
    autoApproved: false,
  };
}

module.exports = {
  investigateFinding,
  reassessEngineerProposal,
};
