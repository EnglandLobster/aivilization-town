/**
 * Civilization custody and conservation contracts (W5 Wave 0, RFC W5 §4 CV1–CV5). Types and frozen
 * constants only; block Ⅰ owns this directory and adds the custody fold and the pure checks.
 *
 * Custody belongs to no town (CA1): `civ:escrow:<contractId>` holds an accepted price until it
 * settles or refunds, `civ:travel:<journeyId>` the cash a traveller carries, `civ:transit:<id>` the
 * goods on the trunk line. Every check takes numbers only and returns named failures.
 */

export const CIV_CONSERVATION_INVARIANTS = ['CV1', 'CV2', 'CV3', 'CV4', 'CV5'] as const;
export type CivConservationInvariant = (typeof CIV_CONSERVATION_INVARIANTS)[number];

export const CIV_CUSTODY_PREFIXES = {
  escrow: 'civ:escrow:',
  travel: 'civ:travel:',
  transit: 'civ:transit:',
} as const;

/** One town's side of CV1 at a checkpoint, in integer cents. */
export type CivTownMoneyReading = {
  readonly townId: string;
  readonly m0Cents: number;
  readonly openingM0Cents: number;
  /** Cumulative net inflow from `world` (BoP v5 counterparty `world`) plus authority injection. */
  readonly worldNetCents: number;
};

/** One town's side of CV2 for one commodity at a checkpoint. */
export type CivTownGoodsReading = {
  readonly townId: string;
  readonly commodity: string;
  readonly stock: number;
  readonly openingStock: number;
  /** Production − consumption − loss + net port imports, cumulative. */
  readonly localNet: number;
};

export type CivConservationFailure = {
  readonly invariant: CivConservationInvariant;
  readonly detail: string;
};

// Block Ⅰ: the custody fold and the pure CV1–CV3 checks live beside this contract.
export * from './custody';
export * from './conservation';
