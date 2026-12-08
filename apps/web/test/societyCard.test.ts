import societyObservation from './fixtures/society-observation-v1.json';
import { parseSocietyObservationDocument } from '@aivilization/observability';
import type { SocietyDocument } from '../client/society/model';
import { describe, expect, test } from 'vitest';
import { buildPlaceNodes } from '../client/society/logic/layout';
import {
  QUOTE_BADGE,
  assertDocumentQuotes,
  assertQuoteAttribution,
  buildResidentView,
  channelLabel,
  displayNameFor,
  ledgerSummary,
  personAt,
  quoteViolations,
  relationshipLabel,
  residentIds,
  residentList,
  residentTimeline,
} from '../client/society/logic/card';

const document = parseSocietyObservationDocument(societyObservation);
const frame = document.frames[document.frames.length - 1]!;
const nodes = buildPlaceNodes(
  document.places,
  frame.people.map((person) => person.locationId),
);
const placeLabels = new Map(nodes.map((node) => [node.locationId, node.label]));
const card = document.residents.find((entry) => entry.residentId === 'resident-0001')!;

describe('resident card mapping', () => {
  test('keeps the day card honest: facts, activity spans and quotes stay in separate lanes', () => {
    const view = buildResidentView(document, 'resident-0001', frame, placeLabels)!;
    expect(view.name).toBe('居民 0001');
    expect(view.category).toBe('resident');
    expect(view.hasCard).toBe(true);
    expect(view.present).toBe(true);
    expect(view.stageLabel).toBe('闲置');
    expect(view.placeLabel).toBe('Clinic');
    expect(view.physiology.map((fact) => fact.key)).toEqual([
      'energy',
      'satiety',
      'health',
      'mood',
      'stress',
    ]);
    expect(view.physiology.find((fact) => fact.key === 'mood')?.max).toBe(100);
    expect(view.timeline.some((row) => row.lane === 'activity')).toBe(true);
    expect(view.timeline.some((row) => row.lane === 'fact')).toBe(true);
    for (let index = 1; index < view.timeline.length; index += 1) {
      expect(view.timeline[index]!.at).toBeGreaterThanOrEqual(view.timeline[index - 1]!.at);
    }
    for (const row of view.timeline.filter((entry) => entry.lane === 'activity')) {
      expect(row.approximate).toBe(true);
      expect(row.factId).toBeUndefined();
    }
  });

  test('summarizes the ledger with direction and counterparty names', () => {
    const view = buildResidentView(document, 'resident-0001', frame, placeLabels)!;
    expect(view.ledger.count).toBe(2);
    expect(view.ledger.inflow).toBe(0);
    expect(view.ledger.outflow).toBeCloseTo(13.3333, 4);
    expect(view.ledger.net).toBeCloseTo(-13.3333, 4);
    expect(view.ledger.rows[0]!.direction).toBe('out');
    expect(view.ledger.rows.some((row) => row.counterparty === '居民 0002')).toBe(true);
    expect(view.ledger.rows.every((row) => row.amountLabel.includes('unit'))).toBe(true);
  });

  test('resolves relationship names without inventing links', () => {
    const view = buildResidentView(document, 'resident-0001', frame, placeLabels)!;
    expect(view.relationships.map((row) => row.kind)).toEqual([
      'counterparty',
      'message',
      'review',
    ]);
    expect(view.relationships.every((row) => row.otherName === '居民 0002')).toBe(true);
    expect(relationshipLabel('employer')).toBe('雇主');
    expect(relationshipLabel('counterparty')).toBe('交易对方');
  });

  test('renders every quote with its attribution badge and fact id', () => {
    const view = buildResidentView(document, 'resident-0001', frame, placeLabels)!;
    expect(view.quotes).toHaveLength(3);
    for (const quote of view.quotes) {
      expect(quote.badge).toBe(QUOTE_BADGE);
      expect(quote.factId).toMatch(/^fact-/);
      expect(quote.text.length).toBeGreaterThan(0);
    }
    expect(view.quotes.map((quote) => quote.channel)).toEqual(['当面', '私信', '评价原文']);
    expect(channelLabel('public-post')).toBe('公开发言');
  });

  test('a paraphrased quote is refused, not relabelled', () => {
    const broken = {
      ...document,
      residents: document.residents.map((entry) =>
        entry.residentId === 'resident-0001'
          ? {
              ...entry,
              day: {
                ...entry.day,
                quotes: entry.day.quotes.map((quote) => ({
                  ...quote,
                  attribution: 'observer-summary',
                })),
              },
            }
          : entry,
      ),
    } as unknown as SocietyDocument;
    expect(() => buildResidentView(broken, 'resident-0001', frame, placeLabels)).toThrow(
      /resident-card:quote/,
    );
    expect(() => assertDocumentQuotes([broken.residents[0]!])).toThrow(/expected-resident/);
    expect(() =>
      assertQuoteAttribution({
        at: 0,
        authorId: 'resident-0001',
        channel: 'in-person',
        text: '转述',
        factId: 'fact-9',
        attribution: 'summary',
      } as never),
    ).toThrow(/expected-resident-original-words/);
    expect(quoteViolations([broken.residents[0]!])).toHaveLength(3);
  });

  test('a frame-only resident still gets a placeholder view without made-up quotes', () => {
    const visitorFrame = {
      ...frame,
      people: [
        ...frame.people,
        {
          residentId: 'visitor-0001',
          displayName: '过客甲',
          category: 'visitor' as const,
          locationId: 'market',
          activity: { stage: 'trading' as const, since: frame.at },
        },
      ],
    };
    const view = buildResidentView(document, 'visitor-0001', visitorFrame, placeLabels)!;
    expect(view.name).toBe('过客甲');
    expect(view.hasCard).toBe(false);
    expect(view.quotes).toEqual([]);
    expect(view.ledger.count).toBe(0);
    expect(view.stageLabel).toBe('交易中');
    expect(buildResidentView(document, 'nobody', frame, placeLabels)).toBeNull();
  });

  test('lists residents once and resolves display names', () => {
    expect(residentIds(document)).toEqual(['resident-0001', 'resident-0002', 'resident-0003']);
    const list = residentList(document, frame, placeLabels);
    expect(list).toHaveLength(3);
    expect(list.find((row) => row.residentId === 'resident-0003')).toMatchObject({
      stage: 'idle',
      placeLabel: 'Town Square',
      stageLabel: '闲置',
      present: true,
    });
    expect(displayNameFor('resident-0002')).toBe('居民 0002');
    expect(displayNameFor('resident-0002', '阿二')).toBe('阿二');
    expect(personAt(document, frame, 'resident-0002')?.locationId).toBe('market');
  });

  test('merges facts and spans without duplicating them and marks spans approximate', () => {
    const rows = residentTimeline(card, document.frames);
    expect(rows.filter((row) => row.lane === 'fact')).toHaveLength(card.day.timeline.length);
    expect(rows.filter((row) => row.lane === 'activity').length).toBeGreaterThan(0);
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
    const ledger = ledgerSummary(card, new Map([['resident-0002', '阿二']]));
    expect(ledger.rows.find((row) => row.factId === 'fact-11')?.counterparty).toBe('阿二');
  });
});
