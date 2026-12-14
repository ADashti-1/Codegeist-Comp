'use strict';

const { analyzeImpact, LEVEL_NAMES } = require('./model');

const IMPACT_CATEGORIES = {
  DIRECT: 'DIRECT',
  INDIRECT: 'INDIRECT',
  POTENTIAL_REVIEW: 'POTENTIAL_REVIEW',
  NO_DEMONSTRATED_IMPACT: 'NO_DEMONSTRATED_IMPACT',
};

const IMPACT_CLASSES = {
  CONFIRMED_IMPACT: 'CONFIRMED_IMPACT',
  POTENTIAL_IMPACT: 'POTENTIAL_IMPACT',
  REQUIRES_HUMAN_REVIEW: 'REQUIRES_HUMAN_REVIEW',
  NO_IDENTIFIED_IMPACT: 'NO_IDENTIFIED_IMPACT',
};

function parseJiraChangelog(changelog = []) {
  const recentChanges = [];
  for (const entry of changelog || []) {
    const at = entry.created || null;
    const author = (entry.author && entry.author.displayName) || 'Unknown';
    for (const item of entry.items || []) {
      recentChanges.push({
        at,
        author,
        field: item.field || 'unknown',
        from: item.fromString || item.from || '',
        to: item.toString || item.to || '',
      });
    }
  }
  return {
    hasJiraChangelog: recentChanges.length > 0,
    recentChanges: recentChanges.slice(0, 15),
    note: recentChanges.length
      ? `Retrieved ${recentChanges.length} recent field change(s) from Jira changelog.`
      : 'No recent Jira field changelog entries available; dependency analysis is based on current graph state.',
  };
}

/**
 * Builds a live, safety-specific change-impact assessment for `issueKey`.
 * Classifies all project items into 4 explicit categories without blindly
 * invalidating unrelated downstream evidence.
 */
function buildLiveChangeImpact(graph, issueKey, evidenceItems = [], gsnDoc = null, options = {}) {
  const impact = analyzeImpact(graph, issueKey);
  const changeSummary = parseJiraChangelog(options.changelog || []);
  const allFindings = Array.isArray(options.findings) ? options.findings : [];

  if (!impact.inSafetyScope) {
    return {
      issueKey,
      inSafetyScope: false,
      message: impact.message,
      changeSummary,
      affectedItems: [],
      affectedEvidence: [],
      affectedClaims: [],
      affectedFindings: [],
      verificationRecommendations: [],
      recommendedActions: [],
      counts: {
        direct: 0,
        indirect: 0,
        potentialReview: 0,
        noDemonstratedImpact: graph.nodes.size,
        confirmed: 0,
        potential: 0,
        requiresReview: 0,
        noImpact: graph.nodes.size,
      },
    };
  }

  const directKeys = new Set([issueKey]);
  for (const p of graph.parents.get(issueKey) || []) directKeys.add(p);
  for (const c of graph.children.get(issueKey) || []) directKeys.add(c);

  const threadKeys = new Set([
    issueKey,
    ...impact.upstream.map((u) => u.key),
    ...impact.downstream.map((d) => d.key),
  ]);
  const siblingKeys = new Set(impact.affectedSiblings.map((s) => s.key));

  const affectedItems = [];
  for (const n of graph.nodes.values()) {
    let category = IMPACT_CATEGORIES.NO_DEMONSTRATED_IMPACT;
    let impactClass = IMPACT_CLASSES.NO_IDENTIFIED_IMPACT;
    let dependencyType = 'NONE';
    let reassessmentNeeded = false;
    let reason = 'No dependency path to the changed item.';

    if (directKeys.has(n.key)) {
      category = IMPACT_CATEGORIES.DIRECT;
      impactClass = IMPACT_CLASSES.CONFIRMED_IMPACT;
      dependencyType = 'DIRECT';
      reassessmentNeeded = true;
      reason = n.key === issueKey
        ? 'Changed engineering item — direct source of modification.'
        : 'Direct 1-hop Jira dependency; interface or requirement alignment must be verified.';
    } else if (threadKeys.has(n.key)) {
      category = IMPACT_CATEGORIES.INDIRECT;
      impactClass = IMPACT_CLASSES.POTENTIAL_IMPACT;
      dependencyType = 'INDIRECT';
      reassessmentNeeded = true;
      reason = 'Transitive dependency in the same safety thread; assess whether change propagates across intermediate nodes.';
    } else if (siblingKeys.has(n.key)) {
      category = IMPACT_CATEGORIES.POTENTIAL_REVIEW;
      impactClass = IMPACT_CLASSES.REQUIRES_HUMAN_REVIEW;
      dependencyType = 'SIBLING';
      reassessmentNeeded = true;
      reason = 'Sibling implementation sharing a safety requirement; human review needed for shared interface or timing impact.';
    }

    affectedItems.push({
      key: n.key,
      summary: n.summary,
      level: LEVEL_NAMES[n.level] || 'Implementation',
      asil: n.asil || 'n/a',
      status: n.status || 'Unknown',
      category,
      impactClass,
      dependencyType,
      reassessmentNeeded,
      reason,
    });
  }

  const rankOrder = {
    [IMPACT_CATEGORIES.DIRECT]: 0,
    [IMPACT_CATEGORIES.INDIRECT]: 1,
    [IMPACT_CATEGORIES.POTENTIAL_REVIEW]: 2,
    [IMPACT_CATEGORIES.NO_DEMONSTRATED_IMPACT]: 3,
  };
  affectedItems.sort((a, b) => rankOrder[a.category] - rankOrder[b.category] || a.key.localeCompare(b.key));

  const impactedKeySet = new Set(
    affectedItems.filter((i) => i.category !== IMPACT_CATEGORIES.NO_DEMONSTRATED_IMPACT).map((i) => i.key),
  );

  // Only flag evidence linked to directly/indirectly impacted items.
  const affectedEvidence = (evidenceItems || [])
    .filter((ev) => {
      const refs = [ev.testKey, ...(ev.requirementKeys || []), ...(ev.implementationKeys || [])].filter(Boolean);
      return refs.some((k) => impactedKeySet.has(k));
    })
    .map((ev) => ({
      id: ev.id,
      testKey: ev.testKey,
      summary: ev.summary,
      freshnessStatus: ev.freshnessStatus,
      impactNote: directKeys.has(ev.testKey) || (ev.implementationKeys || []).some((k) => directKeys.has(k))
        ? 'Direct dependency changed — verify test scope and re-run if behaviour changed.'
        : 'Indirect dependency changed — review relevance before invalidating.',
    }));

  const affectedClaims = ((gsnDoc && gsnDoc.nodes) || [])
    .filter((c) => (c.jiraKeys || []).some((k) => impactedKeySet.has(k)))
    .map((c) => ({
      id: c.id,
      type: c.type,
      title: c.title,
      jiraKeys: c.jiraKeys || [],
      status: c.dynamicStatus || 'CURRENT',
    }));

  const verificationRecommendations = impact.reverification.map((t) => ({
    key: t.key,
    summary: t.summary,
    result: t.result,
    recommendation:
      t.result === 'FAILED'
        ? 'Mandatory fix & re-run (test currently FAILED).'
        : directKeys.has(t.key)
          ? 'Re-run recommended (directly linked to changed item).'
          : 'Review test scope; re-run if interface or timing changed.',
  }));

  const recommendedActions = [
    {
      actionType: 'CREATE_FOLLOWUP',
      label: 'Create Jira follow-up task',
      description: `Track engineering follow-up for ${issueKey} (${impact.highestAsil}).`,
    },
    ...(verificationRecommendations.length
      ? [
          {
            actionType: 'REQUEST_TEST_RERUN',
            label: 'Request test re-run',
            description: `Request re-verification for ${verificationRecommendations.map((v) => v.key).join(', ')}.`,
          },
        ]
      : []),
    {
      actionType: 'FLAG_EVIDENCE',
      label: 'Flag evidence for review',
      description: `Mark linked evidence for ${issueKey} as requiring reassessment.`,
    },
  ];

  const affectedFindings = allFindings.filter((f) => impactedKeySet.has(f.key));

  return {
    issueKey,
    inSafetyScope: true,
    changeSummary,
    impact,
    affectedItems,
    affectedEvidence,
    affectedClaims,
    affectedFindings,
    verificationRecommendations,
    recommendedActions,
    counts: {
      direct: affectedItems.filter((i) => i.category === IMPACT_CATEGORIES.DIRECT).length,
      indirect: affectedItems.filter((i) => i.category === IMPACT_CATEGORIES.INDIRECT).length,
      potentialReview: affectedItems.filter((i) => i.category === IMPACT_CATEGORIES.POTENTIAL_REVIEW).length,
      noDemonstratedImpact: affectedItems.filter((i) => i.category === IMPACT_CATEGORIES.NO_DEMONSTRATED_IMPACT).length,
      confirmed: affectedItems.filter((i) => i.impactClass === IMPACT_CLASSES.CONFIRMED_IMPACT).length,
      potential: affectedItems.filter((i) => i.impactClass === IMPACT_CLASSES.POTENTIAL_IMPACT).length,
      requiresReview: affectedItems.filter((i) => i.impactClass === IMPACT_CLASSES.REQUIRES_HUMAN_REVIEW).length,
      noImpact: affectedItems.filter((i) => i.impactClass === IMPACT_CLASSES.NO_IDENTIFIED_IMPACT).length,
    },
  };
}

function formatImpactMarkdown(data) {
  if (!data || !data.inSafetyScope) return `# Change Impact Assessment — ${data && data.issueKey}\n\nNot in safety scope.`;
  const { impact } = data;
  return [
    `# SafetyThread Change Impact Assessment — ${data.issueKey}`,
    '',
    `- **Summary:** ${impact.summary}`,
    `- **Lifecycle Level:** ${impact.level}`,
    `- **Highest ASIL:** ${impact.highestAsil} (Risk: ${impact.riskLevel})`,
    `- **Blast Radius:** ${impact.blastRadius} items`,
    `- **Required Review:** ${impact.review.independence}`,
    '',
    '## Impact Classification',
    `- Direct: ${data.counts.direct}`,
    `- Indirect: ${data.counts.indirect}`,
    `- Potential (Review): ${data.counts.potentialReview}`,
    `- No Demonstrated Impact: ${data.counts.noDemonstratedImpact}`,
    '',
    '## Verification Recommendations',
    ...(data.verificationRecommendations.length
      ? data.verificationRecommendations.map((v) => `- **${v.key}** (${v.result}): ${v.recommendation}`)
      : ['- No verification tests linked.']),
  ].join('\n');
}

module.exports = {
  IMPACT_CATEGORIES,
  IMPACT_CLASSES,
  buildLiveChangeImpact,
  formatImpactMarkdown,
};
