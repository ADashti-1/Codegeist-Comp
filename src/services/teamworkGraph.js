import api from '@forge/api';

/**
 * Teamwork Graph integration (Forge Preview API).
 *
 * SafetyThread uses the graph for things Jira issue links alone cannot answer:
 *  1. Evidence: which pull requests / commits / builds / deployments implement
 *     a safety item (jiraWorkItemDevelopmentArtifacts) -> "is the change in code
 *     actually traced?" and "has it already shipped?"
 *  2. Goals: which company goals a safety item rolls up to (jiraWorkItemGoals).
 *  3. Independence: which teams the author belongs to (atlassianUserInTeams), so
 *     the confirmation review for ASIL C/D can be steered outside the author's team.
 *
 * The graph is in Preview and each object type needs its own scope; missing
 * scopes silently drop rows. Every call is therefore best-effort and returns
 * { available, ... } instead of throwing.
 */

export const issueAri = (cloudId, issueId) => `ari:cloud:jira:${cloudId}:issue/${issueId}`;
export const userAri = (accountId) => `ari:cloud:identity::user/${accountId}`;

async function runQuery(query, variables) {
  const res = await api.asUser().requestTeamworkGraph(query, variables);
  const json = res && typeof res.json === 'function' ? await res.json() : res;
  if (!json) throw new Error('Empty Teamwork Graph response');
  if (json.errors && json.errors.length && !json.data) throw new Error(json.errors.map((e) => e.message).join('; '));
  return json;
}

/** Tries query variants in order (schema is Preview) and returns the first that validates. */
async function firstWorking(variants, variables) {
  let lastErr;
  for (const q of variants) {
    try {
      const json = await runQuery(q, variables);
      if (json.errors && json.errors.length) {
        lastErr = new Error(json.errors.map((e) => e.message).join('; '));
        // Partial data is still useful.
        if (json.data) return json;
        continue;
      }
      return json;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('No query variant succeeded');
}

const edgesOf = (conn) => ((conn && conn.edges) || []).map((e) => e && e.node).filter(Boolean);

const ARTIFACT_QUERIES = [
  `query safetythread_devArtifacts($workItemAri: ID!) {
    jiraWorkItemDevelopmentArtifacts(id: $workItemAri, first: 25) {
      edges { node { __typename
        ... on ExternalPullRequest { id title containerId }
        ... on ExternalRepository { id name } } }
      pageInfo { hasNextPage endCursor }
    }
  }`,
  `query safetythread_devArtifactsMinimal($workItemAri: ID!) {
    jiraWorkItemDevelopmentArtifacts(id: $workItemAri, first: 25) {
      edges { node { __typename } }
    }
  }`,
];

const GOAL_QUERIES = [
  `query safetythread_goals($id: ID!) {
    jiraWorkItemGoals(id: $id, first: 25) { edges { node { __typename ... on AtlassianGoal { id name } } } }
  }`,
  `query safetythread_goalsMinimal($id: ID!) {
    jiraWorkItemGoals(id: $id, first: 25) { edges { node { __typename } } }
  }`,
];

const TEAM_QUERIES = [
  `query safetythread_teams($userId: ID!) {
    atlassianUserInTeams(userId: $userId, first: 25) { edges { node { __typename ... on AtlassianTeam { id displayName } } } }
  }`,
  `query safetythread_teamsName($userId: ID!) {
    atlassianUserInTeams(userId: $userId, first: 25) { edges { node { __typename ... on AtlassianTeam { id name } } } }
  }`,
  `query safetythread_teamsMinimal($userId: ID!) {
    atlassianUserInTeams(userId: $userId, first: 25) { edges { node { __typename } } }
  }`,
];

/** Development evidence (PRs, commits, builds, deployments...) for a Jira work item. */
export async function getDevelopmentEvidence(cloudId, issueId) {
  if (!cloudId || !issueId) return { available: false, reason: 'Missing cloudId/issueId' };
  try {
    const json = await firstWorking(ARTIFACT_QUERIES, { workItemAri: issueAri(cloudId, issueId) });
    const nodes = edgesOf(json.data && json.data.jiraWorkItemDevelopmentArtifacts);
    const repos = new Map(nodes.filter((n) => n.__typename === 'ExternalRepository').map((r) => [r.id, r.name]));
    const counts = {};
    for (const n of nodes) counts[n.__typename] = (counts[n.__typename] || 0) + 1;
    const pullRequests = nodes
      .filter((n) => n.__typename === 'ExternalPullRequest')
      .map((p) => ({ id: p.id, title: p.title || 'Pull request', repository: repos.get(p.containerId) || null }));
    return {
      available: true,
      total: nodes.length,
      counts: {
        pullRequests: counts.ExternalPullRequest || 0,
        commits: counts.ExternalCommit || 0,
        branches: counts.ExternalBranch || 0,
        builds: counts.ExternalBuild || 0,
        deployments: counts.ExternalDeployment || 0,
        repositories: counts.ExternalRepository || 0,
        designs: counts.ExternalDesign || 0,
      },
      pullRequests,
      deployed: (counts.ExternalDeployment || 0) > 0,
    };
  } catch (e) {
    return { available: false, reason: String(e.message || e).slice(0, 300) };
  }
}

const BUILD_QUERIES = [
  `query safetythread_builds($workItemAri: ID!) {
    jiraWorkItemDevelopmentArtifacts(id: $workItemAri, first: 50) {
      edges { node { __typename ... on ExternalBuild { id displayName state lastUpdated url } } }
    }
  }`,
];

/**
 * CI builds linked to a work item, with state and timestamp: a passing build
 * newer than an upstream change is objective re-verification evidence for a
 * suspect test. Runs as the signed-in user (the Teamwork Graph is user-scoped).
 */
export async function getBuildEvidence(cloudId, issueId) {
  if (!cloudId || !issueId) return { available: false, builds: [] };
  try {
    const json = await firstWorking(BUILD_QUERIES, { workItemAri: issueAri(cloudId, issueId) });
    const builds = edgesOf(json.data && json.data.jiraWorkItemDevelopmentArtifacts)
      .filter((n) => n.__typename === 'ExternalBuild' && n.lastUpdated)
      .map((b) => ({ id: b.id || null, name: b.displayName || 'Build', state: String(b.state || '').toUpperCase(), at: b.lastUpdated, url: b.url || null }));
    return { available: true, builds };
  } catch (e) {
    return { available: false, builds: [], reason: String(e.message || e).slice(0, 300) };
  }
}

export async function getGoals(cloudId, issueId) {
  if (!cloudId || !issueId) return { available: false, goals: [] };
  try {
    const json = await firstWorking(GOAL_QUERIES, { id: issueAri(cloudId, issueId) });
    const nodes = edgesOf(json.data && json.data.jiraWorkItemGoals);
    return { available: true, goals: nodes.map((g) => ({ id: g.id || null, name: g.name || 'Linked goal' })) };
  } catch (e) {
    return { available: false, goals: [], reason: String(e.message || e).slice(0, 300) };
  }
}

export async function getTeams(accountId) {
  if (!accountId) return { available: false, teams: [] };
  try {
    const json = await firstWorking(TEAM_QUERIES, { userId: userAri(accountId) });
    const nodes = edgesOf(json.data && json.data.atlassianUserInTeams);
    return { available: true, teams: nodes.map((t) => ({ id: t.id || null, name: t.displayName || t.name || 'Team' })) };
  } catch (e) {
    return { available: false, teams: [], reason: String(e.message || e).slice(0, 300) };
  }
}

/**
 * Independence check for confirmation review (ISO 26262-2 confirmation measures):
 * for ASIL C/D the reviewer should not share a team with the author.
 */
export async function checkIndependence({ authorAccountId, reviewerAccountId, highestAsil }) {
  const needsIndependence = highestAsil === 'C' || highestAsil === 'D';
  const [author, reviewer] = await Promise.all([getTeams(authorAccountId), getTeams(reviewerAccountId)]);
  const reviewerIds = new Set(reviewer.teams.map((t) => t.id).filter(Boolean));
  const shared = author.teams.filter((t) => t.id && reviewerIds.has(t.id));
  let status;
  if (!authorAccountId) status = 'NO_AUTHOR';
  else if (!author.available || !reviewer.available) status = 'UNKNOWN';
  else if (authorAccountId === reviewerAccountId) status = needsIndependence ? 'VIOLATION' : 'OK';
  else if (shared.length && needsIndependence) status = 'VIOLATION';
  else status = 'OK';
  return {
    needsIndependence,
    status,
    selfReview: !!authorAccountId && authorAccountId === reviewerAccountId,
    authorTeams: author.teams,
    reviewerTeams: reviewer.teams,
    sharedTeams: shared,
    available: author.available && reviewer.available,
  };
}

/** One call that gathers all graph context for an issue. */
export async function getGraphContext({ cloudId, issueId, authorAccountId, reviewerAccountId, highestAsil }) {
  const [evidence, goals, independence] = await Promise.all([
    getDevelopmentEvidence(cloudId, issueId),
    getGoals(cloudId, issueId),
    checkIndependence({ authorAccountId, reviewerAccountId, highestAsil }),
  ]);
  return { evidence, goals, independence };
}
