/**
 * W5 block Ⅰ's golden-federation beats (RFC W5 §9 Ⅰ). Evidence: scripted fixture.
 *
 * `civilization/federation.test.ts` runs them on three v0-derived member towns of eight (Beiling
 * sells Iron Ingot to Dongdu and Qingshui) through the real coordinator, the real operation
 * registry and the real receive dispatch, checks CV1–CV3 at every epoch checkpoint, and must observe
 * every beat below: each success by name and each refusal by its exact reason.
 */
import type { CivScenarioBeat } from './civBeatTypes';

const beat = (
  name: string,
  feature: CivScenarioBeat['feature'],
  kind: CivScenarioBeat['kind'],
  summary: string,
  refusal?: string,
): CivScenarioBeat => ({
  beat: name,
  feature,
  kind,
  summary,
  ...(refusal === undefined ? {} : { refusal }),
  trace: {},
});

export const TRADE_BEATS: readonly CivScenarioBeat[] = [
  beat(
    'offer-visible-after-latency',
    'inter-town-trade-v1',
    'success',
    'An offer posted in Beiling is not on the Dongdu board at once and is there one hour later.',
  ),
  beat(
    'accept-into-escrow',
    'inter-town-trade-v1',
    'success',
    'A Dongdu buyer accepts: the price leaves the buyer and the town for civilization escrow.',
  ),
  beat(
    'escrow-insufficient',
    'inter-town-trade-v1',
    'refusal',
    'A buyer whose cash does not cover the whole escrow is refused.',
    'trade:escrow-insufficient',
  ),
  beat(
    'offer-taken-on-board',
    'inter-town-trade-v1',
    'refusal',
    'A second buyer in the same town cannot take an offer already taken there.',
    'trade:offer-taken',
  ),
  beat(
    'ship-from-station',
    'inter-town-trade-v1',
    'success',
    'The seller dispatches from the freight station: goods into transit, freight to the carrier.',
  ),
  beat(
    'already-dispatched',
    'inter-town-trade-v1',
    'refusal',
    'A contract is dispatched once.',
    'trade:already-dispatched',
  ),
  beat(
    'over-capacity',
    'inter-town-trade-v1',
    'refusal',
    'A dispatch above the line’s daily freight capacity in this direction is refused.',
    'trade:over-capacity',
  ),
  beat(
    'arrival-and-settlement',
    'inter-town-trade-v1',
    'success',
    'The goods arrive at the buyer’s freight station; the settlement reaches the seller an hour later.',
  ),
  beat(
    'withdrawn-offer-on-board',
    'inter-town-trade-v1',
    'refusal',
    'Once the withdrawal reaches Dongdu, the offer can no longer be accepted there.',
    'trade:offer-withdrawn',
  ),
  beat(
    'accept-after-withdraw-refunded',
    'inter-town-trade-v1',
    'success',
    'A Qingshui acceptance crossing the withdrawal is refused in Beiling and the escrow returns.',
  ),
  beat(
    'deadline-passed',
    'inter-town-trade-v1',
    'refusal',
    'After its ship-by instant the seller can no longer dispatch.',
    'trade:deadline-passed',
  ),
  beat(
    'default-refunded',
    'inter-town-trade-v1',
    'success',
    'At midnight the unshipped contracts default and their escrow returns to the buyers.',
  ),
  beat(
    'crash-recovery-exactly-once',
    'civilization-federation-v1',
    'success',
    'A crash inside an epoch resumes from the last checkpoint; every envelope is received once.',
  ),
  beat(
    'duplicate-envelope',
    'civilization-federation-v1',
    'refusal',
    'Delivering the same envelope again is refused by name and commits nothing (CA3).',
    'civ-envelope-duplicate',
  ),
  beat(
    'town-replays-alone',
    'civilization-federation-v1',
    'success',
    'Each town replays from its own genesis and commits alone to its live state (CV5a).',
  ),
];
