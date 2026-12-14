/**
 * In-memory fake of the parts of Jira Cloud REST v3 and Teamwork Graph that
 * SafetyThread uses. Lets the integration test run the real service code.
 */
'use strict';

const ROLE = ['fusa-hazard', 'fusa-safety-goal', 'fusa-fsr', 'fusa-tsr', 'fusa-impl', 'fusa-test'];

const state = globalThis.__fakeJiraState || (globalThis.__fakeJiraState = {
  issues: new Map(),
  seq: 0,
  comments: [],
  me: { accountId: 'user-reviewer', displayName: 'Rita Reviewer' },
  twgMode: 'error', // 'error' | 'ok'
  calls: [],
});

function reset() {
  state.issues.clear();
  state.seq = 0;
  state.comments = [];
  state.calls = [];
  state.twgMode = 'error';
  state.linkCount = 0;
  state.builds = {};
  state.confluenceMode = 'none';
  state.pages = [];
}

const json = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

// Like real Jira for issueLink (201) and transitions/edit (204): no body at all,
// so res.json() throws "Unexpected end of JSON input" exactly as in production.
const empty = (status) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => JSON.parse(''),
  text: async () => '',
});

function view(issue) {
  return {
    id: issue.id,
    key: issue.key,
    fields: {
      summary: issue.summary,
      labels: [...issue.labels],
      status: { name: issue.cat === 'done' ? 'Done' : issue.cat === 'indeterminate' ? 'In Progress' : 'To Do', statusCategory: { key: issue.cat } },
      issuetype: { name: issue.type },
      assignee: issue.assignee || null,
      fixVersions: (issue.fixVersions || []).map((name) => ({ name })),
      issuelinks: issue.links.map((k) => ({ type: { name: 'Relates' }, outwardIssue: { key: k } })),
    },
  };
}

function runJql(jql) {
  let m = /^key in \(([^)]*)\)$/.exec(jql);
  if (m) {
    const keys = m[1].split(',').map((s) => s.trim());
    const missing = keys.filter((k) => !state.issues.has(k));
    if (missing.length) return { error: `An issue with key '${missing[0]}' does not exist for field 'key'.` };
    return { issues: keys.map((k) => state.issues.get(k)) };
  }
  m = /^project = "([A-Z0-9_]+)" AND labels = ([a-z-]+)$/.exec(jql);
  if (m) return { issues: [...state.issues.values()].filter((i) => i.project === m[1] && i.labels.includes(m[2])) };
  m = /^project = "([A-Z0-9_]+)" AND labels in \(([^)]*)\)$/.exec(jql);
  if (m) {
    const labels = m[2].split(',');
    return { issues: [...state.issues.values()].filter((i) => i.project === m[1] && i.labels.some((l) => labels.includes(l))) };
  }
  m = /^project = "([A-Z0-9_]+)" AND \(labels in \(([^)]*)\) OR fixVersion = "([^"]*)"\)$/.exec(jql);
  if (m) {
    const labels = m[2].split(',');
    return { issues: [...state.issues.values()].filter((i) => i.project === m[1] && (i.labels.some((l) => labels.includes(l)) || (i.fixVersions || []).includes(m[3]))) };
  }
  return { error: `Unsupported JQL in fake: ${jql}` };
}

async function requestJira(path, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  const body = opts.body ? JSON.parse(opts.body) : undefined;
  const [p] = path.split('?');
  state.calls.push(`${method} ${p}`);
  let m;

  if (method === 'POST' && p === '/rest/api/3/search/jql') {
    const r = runJql(body.jql);
    if (r.error) return json(400, { errorMessages: [r.error] });
    const start = body.nextPageToken ? Number(body.nextPageToken) : 0;
    const page = r.issues.slice(start, start + body.maxResults);
    const next = start + body.maxResults < r.issues.length ? String(start + body.maxResults) : undefined;
    return json(200, { issues: page.map(view), nextPageToken: next, isLast: !next });
  }
  if (method === 'GET' && (m = /^\/rest\/api\/3\/issue\/([A-Z0-9_]+-\d+)$/.exec(p))) {
    const i = state.issues.get(m[1]);
    return i ? json(200, view(i)) : json(404, { errorMessages: ['Issue does not exist'] });
  }
  if (method === 'POST' && p === '/rest/api/3/issue') {
    state.seq += 1;
    const key = `${body.fields.project.key}-${state.seq}`;
    state.issues.set(key, { id: String(10000 + state.seq), key, project: body.fields.project.key, summary: body.fields.summary, labels: body.fields.labels || [], cat: 'new', type: 'Task', links: [] });
    return json(201, { id: String(10000 + state.seq), key });
  }
  if (method === 'POST' && p === '/rest/api/3/issue/bulk') {
    const issues = [];
    for (const u of body.issueUpdates) {
      const r = await requestJira('/rest/api/3/issue', { method: 'POST', body: JSON.stringify({ fields: u.fields }) });
      issues.push(await r.json());
    }
    return json(201, { issues, errors: [] });
  }
  if (method === 'POST' && p === '/rest/api/3/issueLink') {
    const a = state.issues.get(body.inwardIssue.key);
    const b = state.issues.get(body.outwardIssue.key);
    if (!a || !b) return json(404, {});
    a.links.push(b.key);
    b.links.push(a.key);
    state.linkCount = (state.linkCount || 0) + 1;
    return empty(201);
  }
  if (method === 'GET' && p === '/rest/api/3/issueLinkType') return json(200, { issueLinkTypes: [{ name: 'Blocks' }, { name: 'Relates' }] });
  if (method === 'GET' && (m = /^\/rest\/api\/3\/project\/([A-Z0-9_]+)$/.exec(p))) {
    return json(200, { key: m[1], issueTypes: [{ id: '1', name: 'Sub-task', subtask: true }, { id: '2', name: 'Task', subtask: false }, { id: '3', name: 'Story', subtask: false }] });
  }
  if ((m = /^\/rest\/api\/3\/issue\/([A-Z0-9_]+-\d+)\/transitions$/.exec(p))) {
    const i = state.issues.get(m[1]);
    if (method === 'GET') {
      return json(200, { transitions: [{ id: '11', to: { statusCategory: { key: 'new' } } }, { id: '21', to: { statusCategory: { key: 'indeterminate' } } }, { id: '31', to: { statusCategory: { key: 'done' } } }] });
    }
    i.cat = { 11: 'new', 21: 'indeterminate', 31: 'done' }[body.transition.id];
    return empty(204);
  }
  if (method === 'POST' && (m = /^\/rest\/api\/3\/issue\/([A-Z0-9_]+-\d+)\/comment$/.exec(p))) {
    state.comments.push({ key: m[1], body: body.body });
    return json(201, { id: 'c1' });
  }
  if (method === 'PUT' && (m = /^\/rest\/api\/3\/issue\/([A-Z0-9_]+-\d+)$/.exec(p))) {
    const i = state.issues.get(m[1]);
    for (const op of body.update.labels) {
      if (op.add && !i.labels.includes(op.add)) i.labels.push(op.add);
      if (op.remove) i.labels = i.labels.filter((l) => l !== op.remove);
    }
    return empty(204);
  }
  if (method === 'GET' && p === '/rest/api/3/myself') return json(200, state.me);
  return json(500, { errorMessages: [`Fake Jira has no route for ${method} ${p}`] });
}

async function requestTeamworkGraph(query, variables) {
  state.calls.push(`TWG ${query.match(/query (\w+)/)[1]}`);
  if (query.includes('safetythread_builds')) {
    // Builds are keyed by issue id (from the work item ARI); independent of twgMode.
    const issueId = String(variables.workItemAri).split('/').pop();
    const builds = (state.builds && state.builds[issueId]) || null;
    if (!builds) return { json: async () => ({ errors: [{ message: 'Cannot query field on type Query' }] }) };
    return { json: async () => ({ data: { jiraWorkItemDevelopmentArtifacts: { edges: builds.map((b) => ({ node: { __typename: 'ExternalBuild', ...b } })) } } }) };
  }
  if (state.twgMode === 'error') return { json: async () => ({ errors: [{ message: 'Cannot query field on type Query' }] }) };
  if (query.includes('jiraWorkItemDevelopmentArtifacts') && query.includes('ExternalPullRequest')) {
    return {
      json: async () => ({
        data: {
          jiraWorkItemDevelopmentArtifacts: {
            edges: [
              { node: { __typename: 'ExternalPullRequest', id: 'pr1', title: 'Ramp limiter: cap jerk on disagreement', containerId: 'r1' } },
              { node: { __typename: 'ExternalRepository', id: 'r1', name: 'brake-ecu-fw' } },
              { node: { __typename: 'ExternalDeployment' } },
            ],
          },
        },
      }),
    };
  }
  if (query.includes('jiraWorkItemGoals')) return { json: async () => ({ data: { jiraWorkItemGoals: { edges: [{ node: { __typename: 'AtlassianGoal', id: 'g1', name: 'Euro NCAP 2026 5-star AEB' } }] } } }) };
  if (query.includes('atlassianUserInTeams') && query.includes('displayName')) {
    const team = variables.userId.endsWith('user-author') || variables.userId.endsWith('user-reviewer') ? 'Brake Control' : 'Safety Office';
    return { json: async () => ({ data: { atlassianUserInTeams: { edges: [{ node: { __typename: 'AtlassianTeam', id: `t-${team}`, displayName: team } }] } } }) };
  }
  return { json: async () => ({ errors: [{ message: 'unexpected' }] }) };
}

// Confluence REST v2: 'none' behaves like a site without Confluence (401).
async function requestConfluence(path, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  const [p] = path.split('?');
  state.calls.push(`CONF ${method} ${p}`);
  if (state.confluenceMode !== 'ok') return json(401, { message: 'Unauthorized; scope does not match' });
  if (method === 'GET' && p === '/wiki/api/v2/spaces') return json(200, { results: [{ id: '777', key: 'FUSA', name: 'Functional Safety' }] });
  if (method === 'POST' && p === '/wiki/api/v2/pages') {
    const body = JSON.parse(opts.body);
    state.pages = state.pages || [];
    const id = String(5000 + state.pages.length);
    state.pages.push({ id, ...body });
    return json(200, { id, title: body.title, _links: { base: 'https://example.atlassian.net/wiki', webui: `/spaces/FUSA/pages/${id}` } });
  }
  return json(404, { message: `Fake Confluence has no route for ${method} ${p}` });
}

const user = { requestJira, requestTeamworkGraph, requestConfluence };
const app = { requestJira }; // like Forge: the Teamwork Graph is user-scoped

function route(strings, ...values) {
  return strings.reduce((acc, s, i) => acc + s + (i < values.length ? encodeURIComponent(values[i]).replace(/%2C/g, ',') : ''), '');
}

const api = { asUser: () => user, asApp: () => app };
module.exports = api;
module.exports.default = api;
module.exports.route = route;
module.exports.__state = state;
module.exports.__reset = reset;
