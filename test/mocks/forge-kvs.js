'use strict';

const store = globalThis.__fakeKvs || (globalThis.__fakeKvs = new Map());
const kvs = {
  get: async (k) => (store.has(k) ? JSON.parse(store.get(k)) : undefined),
  set: async (k, v) => {
    store.set(k, JSON.stringify(v));
  },
  delete: async (k) => {
    store.delete(k);
  },
};
module.exports = { kvs, __store: store };
