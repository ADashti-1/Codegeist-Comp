import { invoke, router } from '@forge/bridge';

export async function callBackend(fnName, payload = {}) {
  return /** @type {Promise<{ok: boolean, data?: any, error?: string}>} */ (invoke(fnName, payload));
}

export function openJiraIssue(issueKey) {
  if (!issueKey) return;
  router.open(`/browse/${issueKey}`);
}
