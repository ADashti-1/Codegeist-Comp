/**
 * SafetyThread domain engine.
 *
 * Pure functions (no Forge/Jira dependencies) that turn a list of Jira issues
 * into an ISO 26262 safety-lifecycle traceability graph and analyse it:
 *   Hazard -> Safety Goal -> Functional Safety Req -> Technical Safety Req
 *          -> Implementation -> Verification
 *
 * Issues are classified by Jira labels (works with any project / issue type
 * scheme, no admin setup needed):
 *   fusa-hazard, fusa-safety-goal, fusa-fsr, fusa-tsr, fusa-test
 *   asil-qm | asil-a | asil-b | asil-c | asil-d
 *   asil-decomposed   (explicit ASIL decomposition per ISO 26262-9 clause 5)
 *   test-failed       (verification executed and failed)
 *   fusa-suspect      (verification passed, but something upstream changed since:
 *                      a "suspect link" that must be re-verified; set and cleared
 *                      automatically by the issue-updated trigger)
 * Any other issue linked into a thread is treated as an Implementation item.
 */

'use strict';

const LEVELS = Object.freeze({
  HAZARD: 0,
  SAFETY_GOAL: 1,
  FSR: 2,
  TSR: 3,
  IMPLEMENTATION: 4,
  VERIFICATION: 5,
});

const LEVEL_NAMES = Object.freeze({
  0: 'Hazard',
  1: 'Safety Goal',
  2: 'Functional Safety Req',
  3: 'Technical Safety Req',
  4: 'Implementation',
  5: 'Verification',
});

const LEVEL_SHORT = Object.freeze({ 0: 'HAZ', 1: 'SG', 2: 'FSR', 3: 'TSR', 4: 'IMPL', 5: 'TEST' });

const ROLE_LABELS = Object.freeze({
  'fusa-hazard': LEVELS.HAZARD,
  'fusa-safety-goal': LEVELS.SAFETY_GOAL,
  'fusa-fsr': LEVELS.FSR,
  'fusa-tsr': LEVELS.TSR,
  'fusa-impl': LEVELS.IMPLEMENTATION,
  'fusa-test': LEVELS.VERIFICATION,
});

/** ASIL ranks. QM = quality managed (no ASIL). */
const ASIL_RANK = Object.freeze({ QM: 0, A: 1, B: 2, C: 3, D: 4 });
const RANK_ASIL = Object.freeze(['QM', 'A', 'B', 'C', 'D']);
/** Weight used for the readiness score: higher integrity => counts more. */
const ASIL_WEIGHT = Object.freeze({ QM: 0.5, A: 1, B: 2, C: 3, D: 4 });

const SEVERITY = Object.freeze({ BLOCKER: 'blocker', MAJOR: 'major', MINOR: 'minor' });

const SUSPECT_LABEL = 'fusa-suspect';

/**
 * Where each rule comes from in ISO 26262:2018 (2nd edition), so a finding can
 * be traced back to the obligation an assessor will check. Clause numbers and
 * titles checked against the published tables of contents of Parts 3, 4, 8, 9.
 */
const RULE_REFS = Object.freeze({
  'HAZ-001': 'ISO 26262-3:2018, 6.4.4 (determination of safety goals)',
  'SG-001': 'ISO 26262-3:2018, 6.4.3–6.4.4 (classification of hazardous events; ASIL of the safety goal)',
  'SG-002': 'ISO 26262-3:2018, 7.4.2 (derivation of functional safety requirements)',
  'FSR-001': 'ISO 26262-4:2018, 6.4.1 (specification of the technical safety requirements)',
  'TSR-001': 'ISO 26262-8:2018, 6.4.3 (management of safety requirements: traceability)',
  'IMPL-001': 'ISO 26262-8:2018, 6.4.3 (management of safety requirements: traceability)',
  'IMPL-002': 'ISO 26262-8:2018, 9.4.3 (verification execution and evaluation)',
  'VER-001': 'ISO 26262-8:2018, clause 9 (verification)',
  'VER-002': 'ISO 26262-8:2018, 9.4.3 (verification execution and evaluation)',
  'VER-003': 'ISO 26262-8:2018, 9.4.3 (verification execution and evaluation)',
  'VER-004': 'ISO 26262-8:2018, clause 8 (change management)',
  'ASIL-001': 'ISO 26262-9:2018, clause 5 (requirements decomposition with respect to ASIL tailoring)',
  'ASIL-002': 'ISO 26262-9:2018, clause 5 (decomposition schemes); clause 7 (analysis of dependent failures)',
});

/** Valid ASIL decomposition schemes (ISO 26262-9:2018 clause 5), notation X(parent). */
const DECOMPOSITION_SCHEMES = Object.freeze({
  D: 'C(D) + A(D), B(D) + B(D), or D(D) + QM(D)',
  C: 'B(C) + A(C), or C(C) + QM(C)',
  B: 'A(B) + A(B), or B(B) + QM(B)',
  A: 'A(A) + QM(A)',
});

/**
 * Review rigour SafetyThread applies to a change, by the highest ASIL it touches.
 * This is the app's configurable policy that mirrors the intent of ISO 26262
 * (higher ASIL => more independence in confirmation measures); it is not a
 * verbatim reproduction of the standard's tables.
 */
const REVIEW_POLICY = Object.freeze({
  D: { reviewers: 2, independence: 'Independent safety assessor from a different team + peer review', label: 'Independent assessment' },
  C: { reviewers: 2, independence: 'Reviewer from a different team + peer review', label: 'Cross-team review' },
  B: { reviewers: 1, independence: 'Peer review by someone other than the author', label: 'Peer review' },
  A: { reviewers: 1, independence: 'Peer review by someone other than the author', label: 'Peer review' },
  QM: { reviewers: 1, independence: 'Standard team review', label: 'Standard review' },
});

function normaliseLabels(labels) {
  return (labels || []).map((l) => String(l).trim().toLowerCase());
}

/** Returns the lifecycle level implied by labels, or null if none. */
function levelFromLabels(labels) {
  const ls = normaliseLabels(labels);
  let level = null;
  for (const l of ls) {
    if (Object.prototype.hasOwnProperty.call(ROLE_LABELS, l)) {
      const lv = ROLE_LABELS[l];
      // If (wrongly) labelled with several roles, the most upstream wins.
      level = level === null ? lv : Math.min(level, lv);
    }
  }
  return level;
}

/** Returns the explicit ASIL from labels ('QM'|'A'..'D') or null. Highest wins. */
function asilFromLabels(labels) {
  let best = null;
  for (const l of normaliseLabels(labels)) {
    const m = /^asil-(qm|a|b|c|d)$/.exec(l);
    if (m) {
      const a = m[1].toUpperCase();
      if (best === null || ASIL_RANK[a] > ASIL_RANK[best]) best = a;
    }
  }
  return best;
}

function maxAsil(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return ASIL_RANK[a] >= ASIL_RANK[b] ? a : b;
}

/**
 * Normalises a raw Jira issue (REST v3 shape) into a SafetyThread node.
 * Accepts already-normalised nodes too (used by tests/demo).
 */
function toNode(issue) {
  if (issue && issue.__node) return issue;
  const f = issue.fields || {};
  const labels = normaliseLabels(f.labels);
  const statusCategory = (f.status && f.status.statusCategory && f.status.statusCategory.key) || 'new';
  const links = [];
  for (const link of f.issuelinks || []) {
    const other = link.outwardIssue || link.inwardIssue;
    if (other && other.key) {
      links.push({
        key: other.key,
        type: (link.type && link.type.name) || 'Relates',
        direction: link.outwardIssue ? 'outward' : 'inward',
      });
    }
  }
  return {
    __node: true,
    id: issue.id ? String(issue.id) : undefined,
    key: issue.key,
    summary: f.summary || '',
    status: (f.status && f.status.name) || 'Unknown',
    statusCategory, // 'new' | 'indeterminate' | 'done'
    issueType: (f.issuetype && f.issuetype.name) || 'Issue',
    assignee: f.assignee ? { accountId: f.assignee.accountId, displayName: f.assignee.displayName } : null,
    labels,
    fixVersions: (f.fixVersions || []).map((v) => v.name),
    explicitLevel: levelFromLabels(labels),
    explicitAsil: asilFromLabels(labels),
    decomposed: labels.includes('asil-decomposed'),
    testFailed: labels.includes('test-failed'),
    suspect: labels.includes(SUSPECT_LABEL),
    links,
  };
}

/**
 * Builds the traceability graph.
 * Edges come from Jira issue links (any link type). Direction in the safety
 * lifecycle is derived from levels: the lower level is the parent ("upstream").
 * Implementation items (unlabelled) are included only when linked to a labelled item.
 */
function buildGraph(rawIssues) {
  const nodes = new Map();
  for (const raw of rawIssues || []) {
    const n = toNode(raw);
    if (n && n.key) nodes.set(n.key, { ...n });
  }

  // Assign levels. Unlabelled issues become Implementation if linked to any labelled one.
  for (const n of nodes.values()) {
    n.level = n.explicitLevel;
  }
  for (const n of nodes.values()) {
    if (n.level !== null && n.level !== undefined) continue;
    const touchesSafety = n.links.some((l) => {
      const o = nodes.get(l.key);
      return o && o.explicitLevel !== null && o.explicitLevel !== undefined;
    });
    n.level = touchesSafety ? LEVELS.IMPLEMENTATION : null;
  }
  for (const [k, n] of nodes) {
    if (n.level === null || n.level === undefined) nodes.delete(k);
  }

  const parents = new Map();
  const children = new Map();
  const peers = new Map();
  for (const k of nodes.keys()) {
    parents.set(k, new Set());
    children.set(k, new Set());
    peers.set(k, new Set());
  }
  for (const n of nodes.values()) {
    for (const l of n.links) {
      const o = nodes.get(l.key);
      if (!o || o.key === n.key) continue;
      if (o.level < n.level) {
        parents.get(n.key).add(o.key);
        children.get(o.key).add(n.key);
      } else if (o.level > n.level) {
        children.get(n.key).add(o.key);
        parents.get(o.key).add(n.key);
      } else {
        peers.get(n.key).add(o.key);
        peers.get(o.key).add(n.key);
      }
    }
  }

  const graph = { nodes, parents, children, peers };
  resolveAsil(graph);
  return graph;
}

/**
 * Effective ASIL: explicit label wins; otherwise inherited as the max ASIL of
 * parents (requirements inherit the ASIL of the goal they refine, ISO 26262-3/4).
 * Verification items inherit from what they verify.
 */
function resolveAsil(graph) {
  const order = [...graph.nodes.values()].sort((a, b) => a.level - b.level);
  for (const n of order) {
    let inherited = null;
    for (const p of graph.parents.get(n.key)) {
      const pn = graph.nodes.get(p);
      inherited = maxAsil(inherited, pn.asil);
    }
    n.inheritedAsil = inherited;
    n.asil = n.explicitAsil || inherited || null;
    n.asilSource = n.explicitAsil ? 'label' : inherited ? 'inherited' : 'none';
  }
}

function walk(graph, startKey, edgeMap) {
  const seen = new Set();
  const stack = [...(edgeMap.get(startKey) || [])];
  while (stack.length) {
    const k = stack.pop();
    if (seen.has(k) || k === startKey) continue;
    seen.add(k);
    for (const nx of edgeMap.get(k) || []) stack.push(nx);
  }
  return [...seen].map((k) => graph.nodes.get(k));
}

const ancestors = (graph, key) => walk(graph, key, graph.parents);
const descendants = (graph, key) => walk(graph, key, graph.children);

/** A passed test is valid evidence only while nothing upstream has changed since. */
function isPassedTest(n) {
  return n.level === LEVELS.VERIFICATION && n.statusCategory === 'done' && !n.testFailed && !n.suspect;
}

function testResult(t) {
  if (t.testFailed) return 'FAILED';
  if (t.suspect) return 'SUSPECT';
  return t.statusCategory === 'done' ? 'PASSED' : 'NOT RUN';
}

/**
 * Traceability gap rules. Each returns findings: {ruleId, severity, key, message, fix}.
 */
function findGaps(graph) {
  const gaps = [];
  const add = (ruleId, severity, n, message, fix) =>
    gaps.push({ ruleId, severity, key: n.key, summary: n.summary, level: LEVEL_NAMES[n.level], asil: n.asil || 'n/a', message, fix, ref: RULE_REFS[ruleId] || '' });
  const kids = (n, level) => [...graph.children.get(n.key)].map((k) => graph.nodes.get(k)).filter((c) => c.level === level);
  const kidsAtOrBelow = (n, minLevel) => [...graph.children.get(n.key)].map((k) => graph.nodes.get(k)).filter((c) => c.level >= minLevel);
  const highAsil = (n) => n.asil === 'C' || n.asil === 'D';

  for (const n of graph.nodes.values()) {
    switch (n.level) {
      case LEVELS.HAZARD:
        if (kids(n, LEVELS.SAFETY_GOAL).length === 0)
          add('HAZ-001', SEVERITY.BLOCKER, n, 'Hazard has no safety goal that mitigates it.', 'Create a safety goal (label fusa-safety-goal) and link it to this hazard.');
        break;
      case LEVELS.SAFETY_GOAL:
        if (!n.explicitAsil)
          add('SG-001', SEVERITY.BLOCKER, n, 'Safety goal has no ASIL assigned.', 'Add an asil-a…asil-d (or asil-qm) label from your HARA.');
        if (kids(n, LEVELS.FSR).length === 0)
          add('SG-002', SEVERITY.BLOCKER, n, 'Safety goal is not refined into any functional safety requirement.', 'Link at least one FSR (label fusa-fsr).');
        break;
      case LEVELS.FSR:
        if (kidsAtOrBelow(n, LEVELS.TSR).filter((c) => c.level !== LEVELS.VERIFICATION).length === 0)
          add('FSR-001', highAsil(n) ? SEVERITY.BLOCKER : SEVERITY.MAJOR, n, 'FSR is not refined into a technical requirement or implementation.', 'Link a TSR (fusa-tsr) or the implementing work item.');
        break;
      case LEVELS.TSR:
        if (kids(n, LEVELS.IMPLEMENTATION).length === 0)
          add('TSR-001', highAsil(n) ? SEVERITY.BLOCKER : SEVERITY.MAJOR, n, 'TSR has no implementing work item.', 'Link the story/task that implements this requirement.');
        break;
      case LEVELS.IMPLEMENTATION:
        if (graph.parents.get(n.key).size === 0)
          add('IMPL-001', SEVERITY.MAJOR, n, 'Implementation is not traced to any safety requirement (unspecified functionality).', 'Link it to the TSR/FSR it implements, or remove it from the safety scope.');
        break;
      default:
        break;
    }

    // Verification coverage for requirements.
    if (n.level === LEVELS.FSR || n.level === LEVELS.TSR) {
      const tests = descendants(graph, n.key).filter((d) => d.level === LEVELS.VERIFICATION);
      if (tests.length === 0) {
        add('VER-001', highAsil(n) ? SEVERITY.BLOCKER : SEVERITY.MAJOR, n, 'Requirement has no verification test.', 'Link a test case (label fusa-test) that verifies this requirement.');
      } else if (tests.some((t) => t.testFailed)) {
        add('VER-002', SEVERITY.BLOCKER, n, `Verification failed: ${tests.filter((t) => t.testFailed).map((t) => t.key).join(', ')}.`, 'Fix the defect and re-run the failed test(s).');
      } else if (tests.some((t) => t.suspect)) {
        add(
          'VER-004',
          highAsil(n) ? SEVERITY.BLOCKER : SEVERITY.MAJOR,
          n,
          `Verification is suspect: ${tests.filter((t) => t.suspect).map((t) => t.key).join(', ')} passed before an upstream change.`,
          'Re-run the suspect test(s) against the changed requirement and record the result with its evidence (report or build) in the SafetyThread panel.',
        );
      } else if (highAsil(n) && !tests.some(isPassedTest)) {
        add('VER-003', SEVERITY.MAJOR, n, 'No passed verification yet for an ASIL C/D requirement.', 'Execute the linked tests and move them to Done.');
      }
    }

    // ASIL inheritance: a refining element must not have a lower ASIL than its
    // parent unless decomposition is explicitly declared.
    const downgraded = n.explicitAsil && n.inheritedAsil && ASIL_RANK[n.explicitAsil] < ASIL_RANK[n.inheritedAsil] && n.level !== LEVELS.VERIFICATION;
    if (downgraded && !n.decomposed) {
      add(
        'ASIL-001',
        SEVERITY.BLOCKER,
        n,
        `ASIL downgrade: labelled ASIL ${n.explicitAsil} but refines ASIL ${n.inheritedAsil} without a declared decomposition.`,
        `Raise to asil-${n.inheritedAsil.toLowerCase()}, or justify it as an ASIL decomposition: label it asil-decomposed and add the redundant, independent partner requirement (valid schemes for ${n.inheritedAsil}: ${DECOMPOSITION_SCHEMES[n.inheritedAsil]}).`,
      );
    }
    // A declared decomposition is only valid with a redundant partner that completes a scheme.
    if (downgraded && n.decomposed) {
      const target = ASIL_RANK[n.inheritedAsil];
      const partners = new Map();
      for (const p of graph.parents.get(n.key)) {
        for (const c of graph.children.get(p)) {
          const cn = graph.nodes.get(c);
          if (cn.key !== n.key && cn.level === n.level && cn.decomposed) partners.set(cn.key, cn);
        }
      }
      const own = ASIL_RANK[n.explicitAsil];
      const valid = [...partners.values()].some((m) => own + ASIL_RANK[m.explicitAsil || m.asil || 'QM'] >= target);
      if (!valid) {
        const needed = RANK_ASIL[Math.max(0, target - own)];
        add(
          'ASIL-002',
          SEVERITY.BLOCKER,
          n,
          `Incomplete ASIL decomposition: ${n.explicitAsil}(${n.inheritedAsil}) has no redundant partner requirement that completes an ASIL ${n.inheritedAsil} scheme.`,
          `Link a redundant requirement under the same parent, labelled asil-decomposed with ASIL ${needed}(${n.inheritedAsil}) or higher (valid schemes: ${DECOMPOSITION_SCHEMES[n.inheritedAsil]}), and show the two are sufficiently independent with a dependent failure analysis.`,
        );
      }
    }

    // Done implementation whose verification is not passed.
    if (n.level === LEVELS.IMPLEMENTATION && n.statusCategory === 'done') {
      const tests = descendants(graph, n.key).filter((d) => d.level === LEVELS.VERIFICATION);
      const reqTests = ancestors(graph, n.key)
        .filter((a) => a.level === LEVELS.FSR || a.level === LEVELS.TSR)
        .flatMap((r) => descendants(graph, r.key).filter((d) => d.level === LEVELS.VERIFICATION));
      const all = [...tests, ...reqTests];
      if (highAsil(n) && all.length > 0 && !all.some(isPassedTest))
        add('IMPL-002', SEVERITY.MAJOR, n, 'Marked done, but none of its verification tests have passed.', 'Run the verification before releasing this change.');
    }
  }

  const sevOrder = { blocker: 0, major: 1, minor: 2 };
  gaps.sort((a, b) => sevOrder[a.severity] - sevOrder[b.severity] || (ASIL_RANK[b.asil] || 0) - (ASIL_RANK[a.asil] || 0) || a.key.localeCompare(b.key));
  return gaps;
}

/**
 * Release / safety-case readiness for a set of issues.
 *
 * The VERDICT never depends on the score: any open blocker means NOT_READY,
 * otherwise any major means CONDITIONAL, otherwise READY.
 *
 * The score is a secondary "traceability health" indicator, fully explained by
 * scoreBreakdown: every non-test safety item carries an ASIL weight
 * (QM 0.5, A 1, B 2, C 3, D 4); a clean item earns its full weight, an item with
 * only major findings half, an item with a blocker nothing. Health = earned /
 * possible weight, minus 3 points per open blocker (capped at 30).
 */
function assessReadiness(graph) {
  const gaps = findGaps(graph);
  const byKey = new Map();
  for (const g of gaps) {
    if (!byKey.has(g.key)) byKey.set(g.key, []);
    byKey.get(g.key).push(g);
  }
  let total = 0;
  let met = 0;
  const countsByLevel = {};
  const asilDistribution = { QM: 0, A: 0, B: 0, C: 0, D: 0, Unassigned: 0 };
  const rowsByAsil = {};
  for (const n of graph.nodes.values()) {
    const name = LEVEL_NAMES[n.level];
    countsByLevel[name] = (countsByLevel[name] || 0) + 1;
    if (n.level !== LEVELS.VERIFICATION) asilDistribution[n.asil || 'Unassigned'] += 1;
    if (n.level === LEVELS.VERIFICATION) continue;
    const a = n.asil || 'QM';
    const w = ASIL_WEIGHT[a];
    const row = rowsByAsil[a] || (rowsByAsil[a] = { asil: a, weight: w, items: 0, clean: 0, majorOnly: 0, blocked: 0, possible: 0, earned: 0 });
    row.items += 1;
    row.possible += w;
    total += w;
    const g = byKey.get(n.key) || [];
    if (g.length === 0) {
      met += w;
      row.clean += 1;
      row.earned += w;
    } else if (!g.some((x) => x.severity === SEVERITY.BLOCKER)) {
      met += w * 0.5;
      row.majorOnly += 1;
      row.earned += w * 0.5;
    } else {
      row.blocked += 1;
    }
  }
  const coverage = total === 0 ? 0 : met / total;
  const blockers = gaps.filter((g) => g.severity === SEVERITY.BLOCKER).length;
  const majors = gaps.filter((g) => g.severity === SEVERITY.MAJOR).length;
  const blockerPenalty = Math.min(30, blockers * 3);
  const score = Math.max(0, Math.round(coverage * 100 - blockerPenalty));
  const scoreBreakdown = {
    rows: ['D', 'C', 'B', 'A', 'QM'].filter((a) => rowsByAsil[a]).map((a) => rowsByAsil[a]),
    possible: total,
    earned: met,
    weightedCoverage: Math.round(coverage * 100),
    blockerPenalty,
    score,
  };

  const requirements = [...graph.nodes.values()].filter((n) => n.level === LEVELS.FSR || n.level === LEVELS.TSR);
  const verified = requirements.filter((r) => descendants(graph, r.key).some(isPassedTest)).length;
  const tests = [...graph.nodes.values()].filter((n) => n.level === LEVELS.VERIFICATION);

  let verdict;
  let verdictReason;
  if (graph.nodes.size === 0) {
    verdict = 'NO_DATA';
    verdictReason = 'No safety items in scope.';
  } else if (blockers > 0) {
    verdict = 'NOT_READY';
    verdictReason = `${blockers} blocking finding${blockers === 1 ? '' : 's'} open. Any blocker means not ready, whatever the health score.`;
  } else if (majors > 0) {
    verdict = 'CONDITIONAL';
    verdictReason = `No blockers, but ${majors} major finding${majors === 1 ? '' : 's'} need a documented disposition before release.`;
  } else {
    verdict = 'READY';
    verdictReason = 'No blocking or major findings: every safety item is traced and verified.';
  }

  return {
    score,
    scoreBreakdown,
    verdict,
    verdictReason,
    blockers,
    majors,
    totalItems: graph.nodes.size,
    countsByLevel,
    asilDistribution,
    requirementCount: requirements.length,
    verifiedRequirementCount: verified,
    verificationCoverage: requirements.length === 0 ? 0 : Math.round((verified / requirements.length) * 100),
    tests: {
      total: tests.length,
      passed: tests.filter(isPassedTest).length,
      failed: tests.filter((t) => t.testFailed).length,
      suspect: tests.filter((t) => t.suspect && !t.testFailed).length,
      pending: tests.filter((t) => !t.testFailed && !t.suspect && t.statusCategory !== 'done').length,
    },
    gaps,
  };
}

/**
 * Change-impact analysis for a single item (ISO 26262-8 clause 8 "change
 * management" style): what is upstream (goals/hazards at risk), what must be
 * re-verified, the highest ASIL touched and the review rigour required.
 */
function analyzeImpact(graph, key) {
  const n = graph.nodes.get(key);
  if (!n) {
    return { inSafetyScope: false, key, message: `${key} is not part of any safety thread (no fusa-* label and not linked to a labelled item).` };
  }
  const up = ancestors(graph, key).sort((a, b) => a.level - b.level);
  const down = descendants(graph, key).sort((a, b) => a.level - b.level);

  // Tests to re-run: tests below the item, plus tests of every requirement above it
  // (a change to an implementation can invalidate the verification of what it implements).
  const reqAbove = up.filter((a) => a.level === LEVELS.FSR || a.level === LEVELS.TSR);
  const testSet = new Map();
  for (const t of down.filter((d) => d.level === LEVELS.VERIFICATION)) testSet.set(t.key, t);
  for (const r of reqAbove) for (const t of descendants(graph, r.key).filter((d) => d.level === LEVELS.VERIFICATION)) testSet.set(t.key, t);
  if (n.level === LEVELS.VERIFICATION) testSet.set(n.key, n);

  // Sibling implementations sharing a requirement may be affected (shared interfaces).
  const siblings = new Map();
  for (const r of reqAbove) {
    for (const c of graph.children.get(r.key)) {
      const cn = graph.nodes.get(c);
      if (cn.level === LEVELS.IMPLEMENTATION && cn.key !== key) siblings.set(cn.key, cn);
    }
  }

  let highest = n.asil;
  for (const x of [...up, ...down]) if (x.level !== LEVELS.VERIFICATION) highest = maxAsil(highest, x.asil);
  const policy = REVIEW_POLICY[highest || 'QM'];

  const goals = up.filter((a) => a.level === LEVELS.SAFETY_GOAL);
  const hazards = up.filter((a) => a.level === LEVELS.HAZARD);
  const tests = [...testSet.values()];
  const blastRadius = up.length + down.length + siblings.size;

  const ownGaps = findGaps(graph).filter((g) => g.key === key);

  const riskLevel =
    highest === 'D' || highest === 'C' ? 'HIGH' : highest === 'B' || highest === 'A' ? 'MEDIUM' : 'LOW';

  return {
    inSafetyScope: true,
    key,
    summary: n.summary,
    level: LEVEL_NAMES[n.level],
    levelShort: LEVEL_SHORT[n.level],
    asil: n.asil || null,
    asilSource: n.asilSource,
    decomposedFrom: decomposedFrom(n),
    highestAsil: highest || 'QM',
    riskLevel,
    blastRadius,
    hazards: hazards.map(brief),
    safetyGoals: goals.map(brief),
    upstream: up.map(brief),
    downstream: down.map(brief),
    affectedSiblings: [...siblings.values()].map(brief),
    reverification: tests.map((t) => ({ ...brief(t), result: testResult(t) })),
    suspect: !!n.suspect,
    review: { ...policy, asil: highest || 'QM' },
    gaps: ownGaps,
  };
}

/** ISO notation for a decomposed ASIL: "A(B)" = ASIL A decomposed from ASIL B. */
function decomposedFrom(n) {
  return n.decomposed && n.explicitAsil && n.inheritedAsil && n.explicitAsil !== n.inheritedAsil ? n.inheritedAsil : null;
}

function brief(n) {
  return {
    key: n.key,
    summary: n.summary,
    level: LEVEL_NAMES[n.level],
    levelShort: LEVEL_SHORT[n.level],
    asil: n.asil || null,
    decomposedFrom: decomposedFrom(n),
    status: n.status,
    statusCategory: n.statusCategory,
  };
}

/**
 * Canonical text of what an approval was based on: the item and everything
 * upstream of it (key, level, ASIL, decomposition, wording, links up).
 * Status and test results are excluded: progressing work does not invalidate
 * an impact analysis, but changing what was analysed does.
 */
function threadFingerprint(graph, key) {
  const n = graph.nodes.get(key);
  if (!n) return null;
  const items = [n, ...ancestors(graph, key)].sort((a, b) => a.key.localeCompare(b.key));
  return items
    .map((i) => [i.key, LEVEL_SHORT[i.level], i.explicitAsil || '-', i.decomposed ? 'dec' : '', i.summary, [...graph.parents.get(i.key)].sort().join(',')].join('|'))
    .join('\n');
}

/** Upstream+downstream chain of an item, grouped by level (for the issue panel). */
function threadFor(graph, key) {
  const n = graph.nodes.get(key);
  if (!n) return null;
  const items = [n, ...ancestors(graph, key), ...descendants(graph, key)];
  const byLevel = {};
  for (let lv = 0; lv <= 5; lv += 1) byLevel[LEVEL_NAMES[lv]] = [];
  for (const i of items) byLevel[LEVEL_NAMES[i.level]].push({ ...brief(i), isSelf: i.key === key, testFailed: !!i.testFailed, suspect: !!i.suspect });
  return { key, byLevel };
}

/** Traceability matrix rows: one per safety goal with its coverage. */
function traceMatrix(graph) {
  const rows = [];
  for (const g of graph.nodes.values()) {
    if (g.level !== LEVELS.SAFETY_GOAL) continue;
    const d = descendants(graph, g.key);
    const reqs = d.filter((x) => x.level === LEVELS.FSR || x.level === LEVELS.TSR);
    const impl = d.filter((x) => x.level === LEVELS.IMPLEMENTATION);
    const tests = d.filter((x) => x.level === LEVELS.VERIFICATION);
    const verifiedReqs = reqs.filter((r) => descendants(graph, r.key).some(isPassedTest)).length;
    rows.push({
      key: g.key,
      summary: g.summary,
      asil: g.asil || null,
      hazards: ancestors(graph, g.key).filter((a) => a.level === LEVELS.HAZARD).map((h) => h.key),
      requirements: reqs.length,
      implementations: impl.length,
      tests: tests.length,
      passedTests: tests.filter(isPassedTest).length,
      failedTests: tests.filter((t) => t.testFailed).length,
      suspectTests: tests.filter((t) => t.suspect && !t.testFailed).length,
      coverage: reqs.length === 0 ? 0 : Math.round((verifiedReqs / reqs.length) * 100),
    });
  }
  rows.sort((a, b) => (ASIL_RANK[b.asil] || 0) - (ASIL_RANK[a.asil] || 0) || a.key.localeCompare(b.key));
  return rows;
}

/* -------------------------------------------------------------------------- */
/* Suspect links (live change detection)                                       */
/* -------------------------------------------------------------------------- */

/** Labels whose change alters what an item means in the safety case. */
const MEANINGFUL_LABEL = /^(asil-(qm|a|b|c|d)|asil-decomposed|fusa-(hazard|safety-goal|fsr|tsr|impl|test))$/;

function labelSet(v) {
  if (Array.isArray(v)) return new Set(v.map((x) => String(x).toLowerCase()));
  return new Set(
    String(v || '')
      .split(/[\s,]+/)
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean),
  );
}

/**
 * Given the items of a Jira changelog, returns the names of the changes that
 * invalidate downstream verification: the requirement text (summary or
 * description) or its ASIL / lifecycle role. Status, links, assignee, comments
 * and housekeeping labels are not content changes and are ignored.
 */
function materialChanges(changelogItems) {
  const out = [];
  for (const it of changelogItems || []) {
    const field = String((it && (it.field || it.fieldId)) || '').toLowerCase();
    if (field === 'summary' || field === 'description') {
      out.push(field);
    } else if (field === 'labels') {
      const before = labelSet(it.fromString != null ? it.fromString : it.from);
      const after = labelSet(it.toString != null ? it.toString : it.to);
      const changed = [...new Set([...before, ...after])].filter((l) => MEANINGFUL_LABEL.test(l) && before.has(l) !== after.has(l));
      if (changed.length) out.push(`labels (${changed.join(', ')})`);
    }
  }
  return [...new Set(out)];
}

/**
 * Tests whose passed result is invalidated when `key` changes: every passed,
 * not already suspect test in its re-verification set. A change to a test
 * itself never makes other tests suspect.
 */
function suspectTargets(graph, key) {
  const n = graph.nodes.get(key);
  if (!n || n.level === LEVELS.VERIFICATION) return [];
  const impact = analyzeImpact(graph, key);
  return impact.reverification
    .filter((t) => t.key !== key)
    .map((t) => graph.nodes.get(t.key))
    .filter((t) => t && t.statusCategory === 'done' && !t.testFailed && !t.suspect)
    .map(brief);
}

module.exports = {
  LEVELS,
  SUSPECT_LABEL,
  RULE_REFS,
  DECOMPOSITION_SCHEMES,
  threadFingerprint,
  materialChanges,
  suspectTargets,
  testResult,
  LEVEL_NAMES,
  LEVEL_SHORT,
  ASIL_RANK,
  RANK_ASIL,
  REVIEW_POLICY,
  SEVERITY,
  levelFromLabels,
  asilFromLabels,
  maxAsil,
  toNode,
  buildGraph,
  ancestors,
  descendants,
  findGaps,
  assessReadiness,
  analyzeImpact,
  threadFor,
  traceMatrix,
};
