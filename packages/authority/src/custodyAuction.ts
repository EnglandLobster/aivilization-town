/**
 * `court-custody-v1`: the judicial auction ladder (RFC W3 §4 D4).
 *
 * The ladder is the custody account's only way to turn property into money. Every step is a public
 * listing at a fixed ask; a buyer who pays the ask while the step is open buys at that price, and
 * the price is the committed fact. When a step's listing window passes unsold, the next step lowers
 * the ask by the agreed basis points, never below the floor; a step at the floor that passes unsold
 * withdraws the listing (no sale). The code never values the asset: the start and the floor are the
 * listing party's own terms.
 */
import { type JudicialAuctionReading, type JudicialAuctionTerms } from './custody';
import type { CustodyDecision } from './custodyLedger';

const ok = <T>(value: T): CustodyDecision<T> => ({ accepted: true, value });
const no = <T>(reason: string): CustodyDecision<T> => ({ accepted: false, reason });
