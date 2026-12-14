import { createHash } from 'crypto';

/**
 * Tamper-evident audit trail.
 *
 * Every sign-off, re-verification and baseline is "sealed": its SHA-256 hash
 * covers its own content plus the hash of the record before it, so editing or
 * deleting any record breaks every hash after it. verifyChain() re-computes the
 * chain on every read and the UI shows the result.
 *
 * This makes tampering detectable, not impossible: it is integrity evidence for
 * an assessor, alongside Jira's own change history of labels and links.
 */

export const GENESIS = 'GENESIS';

export const sha256 = (text) => createHash('sha256').update(String(text)).digest('hex');

/** JSON with object keys sorted at every level, so equal content hashes equally. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

/** Returns the record with prevHash and hash added. */
export function seal(record, prevHash) {
  const body = { ...record, prevHash: prevHash || GENESIS };
  return { ...body, hash: sha256(canonicalJson(body)) };
}

/**
 * Re-computes a chain. Older records written before sealing existed (no hash)
 * may only appear at the start; the chain is anchored at the first sealed
 * record's prevHash because old records are trimmed after MAX_RECORDS.
 */
export function verifyChain(records) {
  const list = records || [];
  let i = 0;
  while (i < list.length && !list[i].hash) i += 1;
  const legacy = i;
  if (i === list.length) return { ok: true, sealed: 0, legacy, head: null };
  let prev = list[i].prevHash;
  for (let j = i; j < list.length; j += 1) {
    const r = list[j];
    if (!r.hash) return { ok: false, sealed: j - i, legacy, brokenAt: j, reason: `Record ${j + 1} is not sealed but follows sealed records.` };
    const { hash, ...body } = r;
    if (body.prevHash !== prev) return { ok: false, sealed: j - i, legacy, brokenAt: j, reason: `Record ${j + 1} does not follow the record before it (a record was removed or reordered).` };
    if (sha256(canonicalJson(body)) !== hash) return { ok: false, sealed: j - i, legacy, brokenAt: j, reason: `Record ${j + 1} was changed after it was sealed.` };
    prev = hash;
  }
  return { ok: true, sealed: list.length - i, legacy, head: prev };
}

/** Appends a sealed record to a chain and returns the new chain (trimmed). */
export function appendSealed(records, record, max) {
  const list = records || [];
  const last = list[list.length - 1];
  const sealed = seal(record, last && last.hash ? last.hash : GENESIS);
  return { chain: [...list, sealed].slice(-max), record: sealed };
}
