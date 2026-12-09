import { expect, test } from 'vitest';
import { digest, sealCommit, stableJson } from './jsonCommitments';

/** A representative commit body: nested tables, arrays, unicode keys and numbers. */
const body = {
  schemaVersion: 'open-society-v1',
  sequence: 7,
  actorId: 'resident-0001',
  requestId: 'req-1',
  fingerprint: 'f'.repeat(64),
  capability: 'world.observe',
  at: 86_400_000,
  result: { ok: true, data: { z: 1, a: [{ b: 2, a: 1 }], 居民: '已提交' }, revision: 7 },
  worldEvents: [
    { type: 'AgentMoved', sequence: 3, payload: { z: 0, a: 1 } },
    {
      type: 'ResidentTimeSettled',
      sequence: 4,
      payload: { bodies: { b: [1, 2, 3], a: [4, 5, 6] } },
    },
  ],
  previousHash: '0'.repeat(64),
};

test('the sealed line is exactly stableJson of the record and the hash is its body digest', () => {
  const sealed = sealCommit(body);
  expect(sealed.hash).toBe(digest(body));
  expect(sealed.text).toBe(stableJson({ ...body, hash: sealed.hash }));
  // The acknowledgement is the result entry as it appears in the line.
  expect(JSON.parse(sealed.resultText)).toEqual(
    (JSON.parse(sealed.text) as { result: unknown }).result,
  );
  expect(sealed.text.endsWith('}')).toBe(true);
});

test('sealing is stable for the same body and independent of member insertion order', () => {
  const reordered = Object.fromEntries(Object.entries(body).reverse());
  expect(sealCommit(reordered).text).toBe(sealCommit(body).text);
  expect(sealCommit(reordered).hash).toBe(sealCommit(body).hash);
});
