import api, { route } from '@forge/api';

/**
 * Confluence publishing for frozen safety-case baselines (Confluence REST v2).
 * Optional: the cockpit only offers it when probe() reaches Confluence on the
 * same site; the baseline itself is always kept in Jira (app storage).
 */

async function read(res, what) {
  const text = await res.text();
  let body = {};
  if (text && text.trim()) {
    try {
      body = JSON.parse(text);
    } catch (_) {
      body = {};
    }
  }
  if (!res.ok) {
    const msg = (body && (body.message || (body.errors && body.errors[0] && (body.errors[0].title || body.errors[0].detail)))) || `HTTP ${res.status}`;
    const err = new Error(`${what} failed: ${msg}`);
    // @ts-ignore
    err.status = res.status;
    throw err;
  }
  return body;
}

const requester = () => {
  const u = api.asUser();
  if (typeof u.requestConfluence !== 'function') throw new Error('Confluence is not available to this app');
  return u;
};

/** Is Confluence reachable for this user? Returns spaces they can see. */
export async function probe() {
  try {
    const res = await requester().requestConfluence(route`/wiki/api/v2/spaces?limit=50&status=current`, { headers: { Accept: 'application/json' } });
    const body = await read(res, 'Listing Confluence spaces');
    return { available: true, spaces: (body.results || []).map((s) => ({ id: String(s.id), key: s.key, name: s.name })) };
  } catch (e) {
    return { available: false, spaces: [], reason: String((e && e.message) || e).slice(0, 200) };
  }
}

/** Creates a page; returns its web URL. */
export async function createPage({ spaceId, title, storageHtml }) {
  const res = await requester().requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ spaceId: String(spaceId), status: 'current', title, body: { representation: 'storage', value: storageHtml } }),
  });
  const page = await read(res, 'Creating the Confluence page');
  const base = (page._links && page._links.base) || '';
  const webui = (page._links && page._links.webui) || '';
  return { id: page.id, url: webui ? `${base}${webui}` : null };
}
