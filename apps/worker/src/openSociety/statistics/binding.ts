/**
 * The real statistics read port (Track S1).
 *
 * `w2bPorts.ts` asks one question: what does a published series' cell say? This adapter answers it
 * from the town's own immutable release book, using the economy reader. A suppressed cell is
 * available but carries no value; an unpublished period is unavailable. No clock, no I/O.
 */
import { readStatisticsCell, type StatisticsReleaseBook } from '@aivilization/economy';
import type { StatisticsReadPort } from '@aivilization/world';

export function createStatisticsReadPort(
  book: StatisticsReleaseBook,
  methodId: string,
): StatisticsReadPort {
  return {
    read: (request) => readStatisticsCell(book, methodId, request),
  };
}
