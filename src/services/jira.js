import api, { route } from '@forge/api';
import { buildGraph } from '../domain/model';

export const FIELDS = ['summary', 'status', 'labels', 'issuelinks', 'issuetype', 'assignee', 'fixVersions'];
export const ROLE_LABEL_LIST = ['fusa-hazard', 'fusa-safety-goal', 'fusa-fsr', 'fusa-tsr', 'fusa-impl', 'fusa-test'];
const MAX_ISSUES = 1000;
const KEY_RE = /^[A-Z][A-Z0-9_]+-\d+$/;
const PROJECT_RE = /^[A-Z][A-Z0-9_]+$/;

const requester = (as) => (as === 'app' ? api.asApp() : api.asUser());

export class UserError extends Error {}

export function normaliseIssueKey(k) {
  const key = String(k || '').trim().toUpperCase();
  if (!KEY_RE.test(key)) throw new UserError(`"${k}" is not a valid Jira issue key (e.g. AEB-12).`);
  return key;
}

export function normaliseProjectKey(k) {
  const key = String(k || '').trim().toUpperCase();
  if (!PROJECT_RE.test(key)) throw new UserError(`"${k}" is not a valid Jira project key (e.g. AEB).`);
  return key;
}

const jqlString = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

async function readJson(res, what) {
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    if (res.status === 404 || res.status === 400) throw new UserError(`${what} failed (${res.status}). ${text.slice(0, 300)}`);
    throw new Error(`${what} failed (${res.status}). ${text.slice(0, 300)}`);
  }
  // Some endpoints (issueLink 201, transitions/PUT 204) reply with an empty body.
  const text = await res.text();
  if (!text || !text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch (_) {
    return {};
  }
}

/** Runs a JQL search with the enhanced search endpoint, following nextPageToken. */
export async function searchIssues(jql, { as = 'user', limit = MAX_ISSUES } = {}) {
  const out = [];
  let nextPageToken;
  do {
    const body = { jql, fields: FIELDS, maxResults: 100 };
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const res = await requester(as).requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await readJson(res, 'Jira search');
    out.push(...(data.issues || []));
    nextPageToken = data.isLast ? undefined : data.nextPageToken;
  } while (nextPageToken && out.length < limit);
  return out.slice(0, limit);
}

async function fetchChunk(chunk, as) {
  try {
    return await searchIssues(`key in (${chunk.join(',')})`, { as, limit: 100 });
  } catch (e) {
    // JQL rejects the whole query if one key is unknown/inaccessible: fall back to one-by-one.
    const out = [];
    for (const k of chunk) {
      try {
        out.push(await getIssue(k, { as }));
      } catch (_) {
        /* not visible to this user: skip */
      }
    }
    return out;
  }
}

/** Fetches issues by key in batches of 50, up to 5 batches at a time. */
async function fetchByKeys(keys, as) {
  const list = [...keys].filter((k) => KEY_RE.test(k));
  const chunks = [];
  for (let i = 0; i < list.length; i += 50) chunks.push(list.slice(i, i + 50));
  const out = [];
  for (let i = 0; i < chunks.length; i += 5) {
    for (const part of await Promise.all(chunks.slice(i, i + 5).map((c) => fetchChunk(c, as)))) out.push(...part);
  }
  return out;
}

/**
 * Loads the safety thread graph for a project (labelled items in the project
 * plus everything they link to, across projects), optionally a fix version,
 * and optionally extra issue keys (e.g. the issue being viewed).
 */
export async function loadGraph({ projectKey, fixVersion = undefined, extraKeys = [], as = 'user' }) {
  const issues = new Map();
  let capped = false;
  if (projectKey) {
    let jql = `project = ${jqlString(projectKey)} AND labels in (${ROLE_LABEL_LIST.join(',')})`;
    if (fixVersion) jql = `project = ${jqlString(projectKey)} AND (labels in (${ROLE_LABEL_LIST.join(',')}) OR fixVersion = ${jqlString(fixVersion)})`;
    const found = await searchIssues(jql, { as });
    if (found.length >= MAX_ISSUES) capped = true;
    for (const i of found) issues.set(i.key, i);
  }
  let frontier = new Set(extraKeys.filter((k) => !issues.has(k)));
  // Expand links up to 3 hops so cross-project chains (e.g. requirements in a
  // systems project, code in a software project) are followed.
  for (let hop = 0; hop < 3; hop += 1) {
    if (frontier.size) {
      for (const i of await fetchByKeys(frontier, as)) issues.set(i.key, i);
    }
    const next = new Set();
    for (const i of issues.values()) {
      const labelled = (i.fields.labels || []).some((l) => ROLE_LABEL_LIST.includes(String(l).toLowerCase()));
      const isExtra = extraKeys.includes(i.key);
      if (!labelled && !isExtra) continue; // only expand from safety items / the viewed issue
      for (const l of i.fields.issuelinks || []) {
        const o = l.outwardIssue || l.inwardIssue;
        if (o && o.key && !issues.has(o.key)) next.add(o.key);
      }
    }
    if (!next.size) break;
    if (issues.size >= MAX_ISSUES) {
      capped = true;
      break;
    }
    frontier = next;
  }
  let list = [...issues.values()];
  if (fixVersion) {
    // Keep the release's items and everything in their thread.
    const g = buildGraph(list);
    const inRelease = list.filter((i) => (i.fields.fixVersions || []).some((v) => v.name === fixVersion)).map((i) => i.key);
    const keep = new Set(inRelease);
    const stack = [...inRelease];
    while (stack.length) {
      const k = stack.pop();
      for (const m of [...(g.parents.get(k) || []), ...(g.children.get(k) || [])]) if (!keep.has(m)) { keep.add(m); stack.push(m); }
    }
    list = list.filter((i) => keep.has(i.key));
  }
  // capped: the project has more safety items than one assessment loads.
  return Object.assign(buildGraph(list), { capped, maxIssues: MAX_ISSUES });
}

export async function getIssue(key, { as = 'user' } = {}) {
  const res = await requester(as).requestJira(route`/rest/api/3/issue/${key}?fields=${FIELDS.join(',')}`, { headers: { Accept: 'application/json' } });
  return readJson(res, `Reading ${key}`);
}

export async function getMyself() {
  const res = await api.asUser().requestJira(route`/rest/api/3/myself`, { headers: { Accept: 'application/json' } });
  return readJson(res, 'Reading current user');
}

export async function addComment(key, adfBody, { as = 'user' } = {}) {
  const res = await requester(as).requestJira(route`/rest/api/3/issue/${key}/comment`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: adfBody }),
  });
  return readJson(res, `Commenting on ${key}`);
}

export async function addLabels(key, labels, { as = 'user' } = {}) {
  const res = await requester(as).requestJira(route`/rest/api/3/issue/${key}`, {
    method: 'PUT',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ update: { labels: labels.map((l) => ({ add: l })) } }),
  });
  return readJson(res, `Labelling ${key}`);
}

export async function removeLabels(key, labels, { as = 'user' } = {}) {
  const res = await requester(as).requestJira(route`/rest/api/3/issue/${key}`, {
    method: 'PUT',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ update: { labels: labels.map((l) => ({ remove: l })) } }),
  });
  return readJson(res, `Unlabelling ${key}`);
}

/** Adds and removes labels in one update, so the issue never passes through a half-classified state. */
export async function updateLabels(key, { add = [], remove = [] }, { as = 'user' } = {}) {
  const ops = [...remove.map((l) => ({ remove: l })), ...add.map((l) => ({ add: l }))];
  if (!ops.length) return {};
  const res = await requester(as).requestJira(route`/rest/api/3/issue/${key}`, {
    method: 'PUT',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ update: { labels: ops } }),
  });
  return readJson(res, `Classifying ${key}`);
}

export async function getProject(projectKey, { as = 'user' } = {}) {
  const res = await requester(as).requestJira(route`/rest/api/3/project/${projectKey}`, { headers: { Accept: 'application/json' } });
  return readJson(res, `Reading project ${projectKey}`);
}

export async function createIssue(fields, { as = 'user' } = {}) {
  const res = await requester(as).requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  });
  return readJson(res, 'Creating issue');
}

/** Bulk create (max 50 per call). Returns created issues in request order. */
export async function createIssuesBulk(fieldsList, { as = 'user' } = {}) {
  const res = await requester(as).requestJira(route`/rest/api/3/issue/bulk`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ issueUpdates: fieldsList.map((fields) => ({ fields })) }),
  });
  const data = await readJson(res, 'Creating issues');
  if (data.errors && data.errors.length) {
    const first = data.errors[0];
    const detail = first.elementErrors ? JSON.stringify(first.elementErrors.errors || first.elementErrors.errorMessages) : '';
    throw new UserError(`Jira rejected ${data.errors.length} demo issue(s): ${detail}`.slice(0, 500));
  }
  return data.issues || [];
}

export async function linkIssues(a, b, typeName, { as = 'user' } = {}) {
  const res = await requester(as).requestJira(route`/rest/api/3/issueLink`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: { name: typeName }, inwardIssue: { key: a }, outwardIssue: { key: b } }),
  });
  return readJson(res, `Linking ${a} and ${b}`);
}

export async function getLinkTypes({ as = 'user' } = {}) {
  const res = await requester(as).requestJira(route`/rest/api/3/issueLinkType`, { headers: { Accept: 'application/json' } });
  const data = await readJson(res, 'Reading link types');
  return data.issueLinkTypes || [];
}

/** Moves an issue to the first available transition whose target status has the given category. */
export async function transitionToCategory(key, categoryKey, { as = 'user' } = {}) {
  const res = await requester(as).requestJira(route`/rest/api/3/issue/${key}/transitions`, { headers: { Accept: 'application/json' } });
  const data = await readJson(res, `Reading transitions of ${key}`);
  const t = (data.transitions || []).find((x) => x.to && x.to.statusCategory && x.to.statusCategory.key === categoryKey);
  if (!t) return false;
  const r2 = await requester(as).requestJira(route`/rest/api/3/issue/${key}/transitions`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ transition: { id: t.id } }),
  });
  await readJson(r2, `Transitioning ${key}`);
  return true;
}
