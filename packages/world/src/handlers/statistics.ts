/**
 * `public-statistics-v1` world handler (Track S1, RFC W2b §4 D3).
 *
 * One monthly checkpoint publishes one immutable release from the accumulator. The lag is the
 * definition's: a period may not be published before `periodEnd + lagDays`, and a correction is a
 * new revision, never a rewrite. The handler reads no clock: the caller passes the committed
 * instant, the accumulator and the period's closing prices.
 */
import {
  appendPublication,
  buildStatisticsPublication,
  latestPublication,
  statisticsDueAt,
  statisticsRows,
  type PublicStatisticsTerms,
  type StatisticsAccumulator,
  type StatisticsPricePoint,
  type StatisticsPublication,
  type StatisticsReleaseBook,
} from '@aivilization/economy';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { StatisticsPublishedPayload, W2BEventOf } from '../w2bEvents';

export type StatisticsEventContext = {
  readonly simulationId: string;
  readonly commandId: string;
  readonly issuedAt: number;
  readonly nextSequence: number;
};

export type PublishStatisticsResult =
  | {
      readonly status: 'published';
      readonly publication: StatisticsPublication;
      readonly book: StatisticsReleaseBook;
      readonly event: W2BEventOf<'StatisticsPublished'>;
    }
  | { readonly status: 'rejected'; readonly reason: string };

/**
 * Publishes one period. A revision is allowed only after the newest revision; a duplicate release
 * id, a lag that has not elapsed or an empty period is refused with a stable reason.
 */
export function publishStatistics(input: {
  readonly terms: PublicStatisticsTerms;
  readonly period: string;
  readonly periodStart: number;
  readonly publishedAt: number;
  readonly releaseId: string;
  readonly accumulator: StatisticsAccumulator;
  readonly prices: readonly StatisticsPricePoint[];
  readonly book: StatisticsReleaseBook;
  readonly context: StatisticsEventContext;
}): PublishStatisticsResult {
  if (input.publishedAt < statisticsDueAt({ terms: input.terms, periodStart: input.periodStart }))
    return { status: 'rejected', reason: 'lag-not-elapsed' };
  const prior = latestPublication(input.book, input.terms.methodId, input.period);
  const revision = prior === undefined ? 1 : prior.revision + 1;
  if (input.accumulator.periods[input.period] === undefined)
    return { status: 'rejected', reason: 'period-empty' };
  let publication: StatisticsPublication;
  try {
    publication = buildStatisticsPublication({
      terms: input.terms,
      releaseId: input.releaseId,
      period: input.period,
      publishedAt: input.publishedAt,
      revision,
      rows: statisticsRows(input.accumulator, input.period),
      prices: input.prices,
    });
  } catch (error) {
    return { status: 'rejected', reason: error instanceof Error ? error.message : String(error) };
  }
  let book: StatisticsReleaseBook;
  try {
    book = appendPublication(input.book, publication);
  } catch (error) {
    return { status: 'rejected', reason: error instanceof Error ? error.message : String(error) };
  }
  const payload: StatisticsPublishedPayload = { publication };
  const event = createEventEnvelope({
    id: `${input.context.commandId}:event:0`,
    simulationId: input.context.simulationId,
    commandId: input.context.commandId,
    type: 'StatisticsPublished',
    payload,
    occurredAt: input.context.issuedAt,
    sequence: input.context.nextSequence,
  }) as W2BEventOf<'StatisticsPublished'>;
  return { status: 'published', publication, book, event };
}
