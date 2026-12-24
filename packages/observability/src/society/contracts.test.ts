import { describe, expect, test } from 'vitest';
import {
  OBSERVATION_FACTS_VERSION,
  OBSERVATION_FLOW_SECTORS,
  OBSERVATION_TRANSGRESSION_CATEGORIES,
  SOCIETY_OBSERVATION_VERSION,
  SOCIETY_QUOTE_ATTRIBUTION,
  isObservationFactStream,
  isSocietyObservationDocument,
  parseObservationFactStream,
  parseSocietyObservationDocument,
  type ObservationFact,
  type ObservationFactStream,
  type SocietyObservationDocument,
} from './index';

const SOURCE = {
  simulationId: 'golden-sample-town',
  seed: 'golden-1',
  manifestDigest: 'a'.repeat(64),
  definitionId: 'aivilization-v0',
  definitionDigest: 'b'.repeat(64),
};

const ORIGIN = { commit: 4, eventIndex: 0, eventType: 'ExampleEvent' };

function fact(index: number, fact: Record<string, unknown>): ObservationFact {
  return {
    factId: `fact-${index}`,
    simulationTime: 1_000 + index,
    origin: { ...ORIGIN, eventIndex: index },
    ...fact,
  } as ObservationFact;
}

function stream(facts: readonly ObservationFact[], untranslated = { total: 0, byEventType: {} }) {
  return {
    contract: OBSERVATION_FACTS_VERSION,
    source: SOURCE,
    window: { from: 0, to: 10_000 },
    facts,
    untranslated,
  };
}

describe('observation-facts-v1', () => {
  test('accepts every fact family, including the reserved transgression slot', () => {
    const facts: ObservationFact[] = [
      fact(0, {
        kind: 'trade',
        buyer: { sector: 'household', id: 'r1' },
        seller: { sector: 'outside' },
        commodity: 'apples',
        quantity: 2,
        total: 12,
        currency: 'CNY',
        insideTown: false,
        venue: 'outside-market',
      }),
      fact(1, {
        kind: 'employment-change',
        change: 'joined',
        residentId: 'r1',
        enterpriseId: 'e1',
        role: 'clerk',
      }),
      fact(2, {
        kind: 'enterprise-lifecycle',
        change: 'founded',
        enterpriseId: 'e1',
        ownerIds: ['r1'],
      }),
      fact(3, {
        kind: 'movement-arrival',
        residentId: 'r1',
        toLocationId: 'market',
        fromLocationId: 'home',
        travelMode: 'walk',
      }),
      fact(4, {
        kind: 'activity-stage',
        residentId: 'r1',
        stage: 'working',
        since: 900,
        locationId: 'workshop',
      }),
      fact(5, {
        kind: 'in-person-speech',
        speakerId: 'r1',
        recipientIds: ['r2'],
        originalWords: '面好了。',
        locationId: 'noodle-shop',
      }),
      fact(6, {
        kind: 'direct-message',
        speakerId: 'r2',
        recipientIds: ['r1'],
        originalWords: '就来。',
      }),
      fact(7, {
        kind: 'attested-review',
        reviewId: 'review-1',
        authorId: 'r1',
        factKind: 'order',
        sourceId: 'order-1',
        stars: 5,
        hasReply: true,
      }),
      fact(8, {
        kind: 'proposal',
        proposalId: 'proposal-1',
        topic: 'tax',
        phase: 'opened',
        proposerId: 'r1',
      }),
      fact(9, {
        kind: 'vote',
        proposalId: 'proposal-1',
        voterId: 'r2',
        choice: 'for',
      }),
      fact(10, {
        kind: 'boundary-flow',
        direction: 'in',
        category: 'goods',
        amount: 12,
        currency: 'CNY',
        counterparty: 'outside',
        commodity: 'apples',
      }),
      fact(11, {
        kind: 'transgression',
        category: OBSERVATION_TRANSGRESSION_CATEGORIES[0],
        actorId: 'r2',
        locationId: 'market',
      }),
    ];
    const parsed = parseObservationFactStream(stream(facts));
    expect(parsed.facts.map((entry) => entry.kind)).toEqual([
      'trade',
      'employment-change',
      'enterprise-lifecycle',
      'movement-arrival',
      'activity-stage',
      'in-person-speech',
      'direct-message',
      'attested-review',
      'proposal',
      'vote',
      'boundary-flow',
      'transgression',
    ]);
  });

  test('refuses a wrong contract, an unknown kind and a bad party sector', () => {
    expect(() =>
      parseObservationFactStream({ ...stream([]), contract: 'observation-facts-v2' }),
    ).toThrow(/expected-observation-facts-v1/);
    expect(() => parseObservationFactStream(stream([fact(0, { kind: 'rumour' })]))).toThrow(
      /expected-one-of-trade/,
    );
    expect(() =>
      parseObservationFactStream(
        stream([
          fact(0, {
            kind: 'trade',
            buyer: { sector: 'village' },
            seller: { sector: 'outside' },
            commodity: 'apples',
            quantity: 1,
            total: 1,
            currency: 'CNY',
            insideTown: false,
          }),
        ]),
      ),
    ).toThrow(/buyer.sector:expected-one-of-household/);
  });

  test('refuses a negative magnitude, a nonsensical star rating and a mismatched untranslated count', () => {
    expect(() =>
      parseObservationFactStream(
        stream([
          fact(0, {
            kind: 'boundary-flow',
            direction: 'out',
            category: 'goods',
            amount: -1,
            currency: 'CNY',
            counterparty: 'outside',
          }),
        ]),
      ),
    ).toThrow(/amount:expected-at-least-0/);
    expect(() =>
      parseObservationFactStream(
        stream([
          fact(0, {
            kind: 'attested-review',
            reviewId: 'review-1',
            authorId: 'r1',
            factKind: 'order',
            sourceId: 'order-1',
            stars: 9,
            hasReply: false,
          }),
        ]),
      ),
    ).toThrow(/stars:expected-at-most-5/);
    expect(() =>
      parseObservationFactStream(stream([], { total: 2, byEventType: { Foo: 1 } })),
    ).toThrow(/total-does-not-add-up/);
  });

  test('keeps facts in journal order and refuses an out-of-order stream', () => {
    const first = fact(0, { kind: 'vote', proposalId: 'p', voterId: 'r1', choice: 'for' });
    const second = {
      ...first,
      factId: 'fact-1',
      origin: { commit: 3, eventIndex: 0 },
    } as ObservationFact;
    expect(() => parseObservationFactStream(stream([first, second]))).toThrow(/out-of-order/);
  });

  test('accepts unknown properties, so a newer producer stays readable', () => {
    const forward = stream([
      fact(0, { kind: 'vote', proposalId: 'p', voterId: 'r1', choice: 'for' }),
    ]);
    (forward as unknown as { future?: string }).future = 'added later';
    (forward.facts[0] as unknown as { future?: string }).future = 'added later';
    expect(isObservationFactStream(forward)).toBe(true);
  });
});

function document(): SocietyObservationDocument {
  return {
    version: {
      contract: SOCIETY_OBSERVATION_VERSION,
      facts: OBSERVATION_FACTS_VERSION,
      schema: 1,
    },
    meta: {
      townId: 'golden-sample-town',
      seed: 'golden-1',
      manifestDigest: SOURCE.manifestDigest,
      definitionId: SOURCE.definitionId,
      definitionDigest: SOURCE.definitionDigest,
      policyVersions: { 'resident-body-v1': 'resident-body-v1' },
      evidence: 'scripted-fixture',
      mode: 'replay',
      simulationTime: 10_000,
      revision: 42,
      frameIntervalMs: 3_600_000,
      generatedWith: { driver: 'agent', model: 'golden-model' },
    },
    overview: {
      population: { residents: 2, visitors: 0 },
      enterprises: { open: 1, founded: 1, closed: 0, bankrupt: 0 },
      moneySupply: 1_000,
      currency: 'CNY',
      trades: { total: 1, insideTown: 0 },
      speech: { inPerson: 1, directMessages: 1 },
    },
    frames: [
      {
        at: 10_000,
        commit: 42,
        people: [
          {
            residentId: 'r1',
            category: 'resident',
            locationId: 'noodle-shop',
            activity: { stage: 'working', since: 9_000 },
            physiology: { energy: 300, satiety: 250, health: 400 },
            mood: { mood: 70, stress: 20 },
          },
        ],
        places: [{ locationId: 'noodle-shop', present: 1, arrivals: 3 }],
      },
    ],
    places: [
      {
        locationId: 'noodle-shop',
        kind: 'shop',
        mapPosition: { x: 0.1, y: 0.2, width: 0.05, height: 0.05 },
        present: 1,
        traffic: [{ at: 10_000, arrivals: 3, present: 1 }],
        residential: false,
      },
    ],
    moneyFlow: {
      currency: 'CNY',
      window: { from: 0, to: 10_000 },
      sectors: OBSERVATION_FLOW_SECTORS.map((sector) => ({
        sector,
        balance: 100,
        inflow: 10,
        outflow: 5,
      })),
      flows: [{ from: 'household', to: 'outside', amount: 12, count: 1 }],
      monetaryAuthority: { injections: 0, withdrawals: 0, net: 0 },
      residual: { amount: 0, accounts: [] },
      conservation: {
        moneySupply: 1_000,
        circulatingAccounts: 1_000,
        boundaryNet: -12,
        monetaryAuthorityNet: 0,
        reconciled: true,
      },
    },
    brains: {
      window: { from: 0, to: 86_400_000 },
      residentDays: 1,
      wakes: { total: 4, byReason: [{ reason: 'daily-reflection', count: 4 }], perResidentDay: 4 },
      requests: {
        total: 9,
        perResidentDay: 9,
        rejected: 1,
        rejectionReasons: [{ reason: 'missing-terms', count: 1 }],
      },
      byCategory: [{ category: 'resident', residentDays: 1, wakes: 4, requests: 9 }],
      extrapolated: false,
    },
    residents: [
      {
        residentId: 'r1',
        category: 'resident',
        day: {
          from: 0,
          to: 86_400_000,
          timeline: [
            {
              at: 9_000,
              until: 12_000,
              kind: 'activity',
              label: 'working',
              locationId: 'workshop',
            },
            { at: 9_500, kind: 'fact', label: 'trade', factId: 'fact-0' },
          ],
          ledger: [
            {
              at: 9_500,
              direction: 'out',
              amount: 12,
              currency: 'CNY',
              counterparty: { sector: 'outside' },
              factId: 'fact-0',
            },
          ],
          relationships: [{ otherId: 'r2', kind: 'message', count: 1, factIds: ['fact-6'] }],
          quotes: [
            {
              at: 9_400,
              authorId: 'r1',
              channel: 'in-person',
              text: '面好了。',
              factId: 'fact-5',
              attribution: SOCIETY_QUOTE_ATTRIBUTION,
            },
          ],
        },
      },
    ],
  };
}

describe('society-observation-v1', () => {
  test('accepts a complete document and the front-end fixture shape', () => {
    const parsed = parseSocietyObservationDocument(document());
    expect(parsed.residents[0]?.day.quotes[0]?.attribution).toBe('resident-original-words');
    expect(parsed.moneyFlow.sectors).toHaveLength(5);
  });

  test('refuses a paraphrase presented as a quote, duplicate residents and a broken frame', () => {
    const paraphrase = {
      ...document(),
      residents: document().residents.map((card, index) =>
        index === 0
          ? {
              ...card,
              day: {
                ...card.day,
                quotes: card.day.quotes.map((quote) => ({
                  ...quote,
                  attribution: 'observer-summary',
                })),
              },
            }
          : card,
      ),
    } as unknown as SocietyObservationDocument;
    expect(() => parseSocietyObservationDocument(paraphrase)).toThrow(
      /attribution:expected-resident-original-words/,
    );
    const duplicate = {
      ...document(),
      residents: [...document().residents, document().residents[0]!],
    } as SocietyObservationDocument;
    expect(() => parseSocietyObservationDocument(duplicate)).toThrow(/duplicate-resident/);
    const broken = {
      ...document(),
      frames: [
        {
          ...document().frames[0]!,
          people: [
            {
              ...document().frames[0]!.people[0]!,
              activity: { stage: 'flying' as 'walking', since: 0 },
            },
          ],
        },
      ],
    } as SocietyObservationDocument;
    expect(() => parseSocietyObservationDocument(broken)).toThrow(/activity.stage:expected-one-of/);
    expect(isSocietyObservationDocument({})).toBe(false);
  });

  test('keeps a rate with no resident-days as null, never 0', () => {
    const empty = {
      ...document(),
      brains: {
        window: { from: 0, to: 86_400_000 },
        residentDays: 0,
        wakes: { total: 0, byReason: [], perResidentDay: null },
        requests: { total: 0, perResidentDay: null, rejected: 0, rejectionReasons: [] },
        byCategory: [],
      },
    } as SocietyObservationDocument;
    expect(parseSocietyObservationDocument(empty).brains.wakes.perResidentDay).toBeNull();
  });
});

test('the fact stream window and source are part of the contract', () => {
  const parsed: ObservationFactStream = parseObservationFactStream(stream([]));
  expect(parsed.source.definitionId).toBe('aivilization-v0');
  expect(parsed.window.to).toBe(10_000);
});
