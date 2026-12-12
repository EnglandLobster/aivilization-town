/**
 * `court-custody-v1` money readings (RFC W3 §4 D4, §6 base debt "custody BoP gap").
 *
 * Custody accounts are domestic circulating accounts: the money they hold is part of the supply, so
 * "money held = money supply" is read with the custody balances included; money moves into custody
 * as a balanced domestic transfer.
 */
import {
  CUSTODY_MONEY_VERSION,
  assertCustodyMoneyReading,
  type CustodyMoneyReading,
} from './custody';

/** One reading per custody account, in id order. */
export function custodyMoneyReadings(
  balances: Readonly<Record<string, number>>,
): readonly CustodyMoneyReading[] {
  return Object.keys(balances)
    .sort()
    .map((custodyId) => {
      const reading: CustodyMoneyReading = {
        version: CUSTODY_MONEY_VERSION,
        custodyId,
        balance: balances[custodyId] ?? 0,
        inMoneySupply: true,
      };
      assertCustodyMoneyReading(reading);
      return reading;
    });
}

/** Money held by every domestic account the caller counted plus every custody account. */
export function moneyHeldWithCustody(input: {
  readonly domesticHeld: number;
  readonly custody: readonly CustodyMoneyReading[];
}): number {
  return input.domesticHeld + input.custody.reduce((sum, reading) => sum + reading.balance, 0);
}

/** The gap between held money (custody included) and the recorded supply; 0 when conserved. */
export function custodyMoneyGap(input: {
  readonly domesticHeld: number;
  readonly custody: readonly CustodyMoneyReading[];
  readonly moneySupply: number;
}): number {
  return moneyHeldWithCustody(input) - input.moneySupply;
}

