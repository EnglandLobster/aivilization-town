import { describe, expect, test } from 'vitest';
import {
  AUTHORIZED_FACT_PROJECTION_VERSION,
  MEMORY_WAKE_SNAPSHOT_VERSION,
  NECESSARY_FACTS_VERSION,
  NOOP_MEMORY_GRAPH,
  NOOP_NECESSARY_FACTS,
  emptyMemoryGraphQueryResult,
  emptyNecessaryFactsResult,
  queryMemoryGraph,
  type MemoryGraphQuery,
  type MemoryQueryResult,
  type MemorySourceKey,
  type MemoryWakeSnapshot,
  type NecessaryFactItem,
} from './memoryArch';

const snapshot: MemoryWakeSnapshot = {
  version: MEMORY_WAKE_SNAPSHOT_VERSION,
  townId: 'county-town-2024-g2',
  residentId: 'ctv2-r001',
  simTime: 105 * 86_400_000,
  worldCommitSequence: 80575,
  privateSequence: 42,
  policyVersion: 'resident-memory-v2',
  wakeId: 'turn-1',
};

const sourceKey: MemorySourceKey = {
  townId: snapshot.townId,
  residentId: snapshot.residentId,
  sourceType: 'experience',
  sourceId: 'exp-1',
  fragmentPosition: 0,
};

describe('memory architecture shared contracts', () => {
  test('no-op graph returns an empty result for all three lanes and echoes the snapshot', () => {
    for (const lane of ['scene', 'voluntary', 'spontaneous'] as const) {
      const request: MemoryGraphQuery = { snapshot, lane };
      const result = NOOP_MEMORY_GRAPH.query(request);
      expect(result.lane).toBe(lane);
      expect(result.snapshot).toBe(snapshot);
      expect(result.items).toEqual([]);
      expect(result.remaining).toBe(0);
      expect(result.nextOffset).toBeUndefined();
      expect(queryMemoryGraph(undefined, request)).toEqual(emptyMemoryGraphQueryResult(request));
    }
  });

  test('no-op necessary-facts entry echoes viewer, decision, counterparty and commit coordinates', () => {
    const result = NOOP_NECESSARY_FACTS.query({
      snapshot,
      decisionType: '签约或约定',
      counterpartyId: 'ctv2-r002',
    });
    expect(result.version).toBe(NECESSARY_FACTS_VERSION);
    expect(result.viewerId).toBe(snapshot.residentId);
    expect(result.decisionType).toBe('签约或约定');
    expect(result.counterpartyId).toBe('ctv2-r002');
    expect(result.commitSequence).toBe(snapshot.worldCommitSequence);
    expect(result.simTime).toBe(snapshot.simTime);
    expect(result.items).toEqual([]);
  });

  test('necessary fact item and query result shapes carry provenance and lookup basis', () => {
    const item: NecessaryFactItem = {
      itemId: 'fact-1',
      category: 'breach-remedy',
      line: '3 月 2 日那单迟交两天，3 月 4 日已补齐。',
      originalRef: 'agreement:A-8',
      originalRefs: ['agreement:A-8', 'obligation:A-8.1'],
      details: {
        lookup: 'authorized-fact-detail',
        ref: 'agreement:A-8',
        recordKind: 'agreement',
      },
      participantIds: ['ctv2-r001', 'ctv2-r002'],
      role: 'buyer',
      source: {
        channel: 'agreement',
        recordKind: 'agreement',
        recordId: 'A-8',
        originalRef: 'agreement:A-8',
      },
      occurredAt: 1_000,
      learnedAt: 1_000,
      counterpartyRelated: true,
    };
    const result = emptyNecessaryFactsResult({ snapshot, decisionType: '普通醒来' });
    expect(result.items).toEqual([]);
    expect(AUTHORIZED_FACT_PROJECTION_VERSION).toBe('authorized-fact-projection-v1');
    expect(item.category).toBe('breach-remedy');

    const queryResult: MemoryQueryResult = {
      sourceKey,
      role: 'buyer',
      occurredAt: 1_000,
      learnedAt: 1_000,
      nature: 'world-fact',
      summary: '和一名供货人有一笔约定',
      lookupBasis: {
        kind: 'authorized-fact-detail',
        originalRef: 'agreement:A-8',
        recordKind: 'agreement',
      },
    };
    expect(queryResult.lookupBasis.kind).toBe('authorized-fact-detail');
    expect(queryResult.sourceKey.fragmentPosition).toBe(0);
  });
});
