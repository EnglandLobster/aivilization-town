/**
 * Resident day-card mapping.
 *
 * The card is built only from the resident's committed day: the fact timeline, the ledger, the
 * relationships and the quotes. Activity spans are read off replay keyframes and marked
 * `approximate` because keyframes sample the body rather than record every transition.
 *
 * Original words are treated as evidence: every quote must carry `resident-original-words` and its
 * fact id, or the card refuses to exist. A paraphrase is not a quote, and a quote is never merged
 * into the system-fact lane.
 */
import type { SocietyCard, SocietyQuoteView, SocietyRelationshipView } from '../model';

const QUOTE_ATTRIBUTION = 'resident-original-words' as const;

const RELATIONSHIP_LABELS: Record<SocietyRelationshipView['kind'], string> = {
  partner: '伴侣',
  kin: '亲属',
  employer: '雇主',
  employee: '雇员',
  customer: '客户',
  counterparty: '交易对方',
  message: '私信往来',
  review: '评价',
  other: '其他',
};

export function relationshipLabel(kind: SocietyRelationshipView['kind']): string {
  return RELATIONSHIP_LABELS[kind];
}

const CHANNEL_LABELS: Record<SocietyQuoteView['channel'], string> = {
  'in-person': '当面',
  'direct-message': '私信',
  'public-post': '公开发言',
  review: '评价原文',
};

export function channelLabel(channel: SocietyQuoteView['channel']): string {
  return CHANNEL_LABELS[channel];
}

type QuoteViolation = {
  readonly residentId: string;
  readonly factId: string;
  readonly reason: string;
};

function quoteViolations(cards: readonly SocietyCard[]): QuoteViolation[] {
  const violations: QuoteViolation[] = [];
  for (const card of cards)
    for (const quote of card.day.quotes) {
      if (quote.attribution !== QUOTE_ATTRIBUTION)
        violations.push({
          residentId: card.residentId,
          factId: quote.factId,
          reason: `expected-${String(QUOTE_ATTRIBUTION)}`,
        });
      else if (!quote.factId)
        violations.push({ residentId: card.residentId, factId: '', reason: 'missing-fact-id' });
    }
  return violations;
}

/** Defense in depth: the contract already rejects anonymous text, and so does the viewer. */
export function assertDocumentQuotes(cards: readonly SocietyCard[]): void {
  const violations = quoteViolations(cards);
  if (violations.length > 0) {
    const first = violations[0]!;
    throw new Error(`resident-card:quote:${first.residentId}:${first.reason}`);
  }
}
