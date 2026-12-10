/**
 * The W3 record validators are total (W3.F review): every record a W3 validator accepts in a real
 * committed payload is corrupted one field at a time, and each corruption must be accepted or
 * refused by a named `invalid-…` error, never a crash inside the validator. The valid fixtures are
 * the records the scripted towns actually committed, so no hand-written fixture can drift from them.
 */
import {
  assertAdjudicatedGrant,
  assertCourtCustodyAccount,
  assertGrantSuspension,
  assertJudicialAuctionTerms,
} from '@aivilization/authority';
import {
  assertCarriageAgreement,
  assertCarriageVehicle,
  assertCarrierQuote,
  assertFranchiseSign,
} from '@aivilization/commerce';
import {
  assertClaimAssignment,
  assertInsolvencyClaim,
  assertInsolvencyDistribution,
  assertInsolvencyPlan,
  assertMortgageInstallment,
  assertMortgageTerms,
  assertPublicBondTerms,
} from '@aivilization/credit';
import {
  assertCustodyMoneyReading,
  assertCustodyReclassification,
  assertDistrictRentFact,
  assertDistrictSeriesPublication,
} from '@aivilization/economy';
import { assertJournalEntry } from '@aivilization/enterprise';
import { assertPublicDebtIssuance } from '@aivilization/governance';
import {
  assertCompositeInventionSpec,
  assertFormatTemplate,
  assertFranchiseAgreement,
  assertPatentGrant,
  assertPatentLicense,
} from '@aivilization/knowledge';
import { assertCompositeProcessSpec, assertConstructionLedger } from '@aivilization/materials';
import {
  assertLandGrant,
  assertPropertyRecord,
  assertPropertyTransfer,
} from '@aivilization/premises';
import { assertMigrantAccess, assertNaturalizationClaim } from '@aivilization/society';

type Validator = (value: never) => void;

export const W3_RECORD_VALIDATORS: Readonly<Record<string, Validator>> = {
  assertAdjudicatedGrant,
  assertGrantSuspension,
  assertCourtCustodyAccount,
  assertJudicialAuctionTerms,
  assertCarrierQuote,
  assertCarriageAgreement,
  assertFranchiseSign,
  assertCarriageVehicle,
  assertClaimAssignment,
  assertInsolvencyClaim,
  assertInsolvencyPlan,
  assertInsolvencyDistribution,
  assertMortgageTerms,
  assertMortgageInstallment,
  assertPublicBondTerms,
  assertCustodyMoneyReading,
  assertCustodyReclassification,
  assertDistrictRentFact,
  assertDistrictSeriesPublication,
  assertJournalEntry: (value: never) => assertJournalEntry(value),
  assertPublicDebtIssuance,
  assertCompositeInventionSpec,
  assertFormatTemplate,
  assertFranchiseAgreement,
  assertPatentGrant: (value: never) => assertPatentGrant(value),
  assertPatentLicense: (value: never) => assertPatentLicense(value),
  assertCompositeProcessSpec,
  assertConstructionLedger,
  assertLandGrant,
  assertPropertyRecord,
  assertPropertyTransfer: (value: never) => assertPropertyTransfer(value),
  assertMigrantAccess,
  assertNaturalizationClaim,
};

const BAD_VALUES: readonly unknown[] = [
  undefined,
  null,
  -1,
  1.5,
  Number.NaN,
  '',
  ' x ',
  [],
  {},
  true,
];

function objects(value: unknown, out: object[] = [], depth = 0): object[] {
  if (depth > 8 || value === null || typeof value !== 'object') return out;
  out.push(value);
  for (const child of Array.isArray(value) ? value : Object.values(value))
    objects(child, out, depth + 1);
  return out;
}

function paths(value: unknown, prefix: readonly (string | number)[] = []): (string | number)[][] {
  if (value === null || typeof value !== 'object') return [];
  const entries: [string | number, unknown][] = Array.isArray(value)
    ? value.map((item, index) => [index, item])
    : Object.entries(value);
  return entries.flatMap(([key, item]) => [[...prefix, key], ...paths(item, [...prefix, key])]);
}

function withValue(root: unknown, path: readonly (string | number)[], next: unknown): unknown {
  if (path.length === 0) return next;
  const [head, ...rest] = path;
  if (Array.isArray(root)) {
    const copy = [...root];
    copy[head as number] = withValue(copy[head as number], rest, next);
    return copy;
  }
  const record = { ...(root as Record<string, unknown>) };
  const child = withValue(record[head as string], rest, next);
  if (child === undefined) delete record[head as string];
  else record[head as string] = child;
  return record;
}

const accepts = (validator: Validator, value: unknown) => {
  try {
    validator(value as never);
    return true;
  } catch {
    return false;
  }
};

/**
 * Sweep every validator over up to `samples` accepted records found in the payloads. Returns the
 * validators that found a record and the crashes (a non-`invalid-` error), which must be empty.
 */
export function sweepW3RecordValidators(
  payloads: readonly unknown[],
  samples = 2,
): { readonly matched: readonly string[]; readonly crashes: readonly string[] } {
  const nodes = payloads.flatMap((payload) => objects(payload));
  const matched: string[] = [];
  const crashes: string[] = [];
  for (const [name, validator] of Object.entries(W3_RECORD_VALIDATORS)) {
    const valid = nodes.filter((node) => accepts(validator, node)).slice(0, samples);
    if (valid.length === 0) continue;
    matched.push(name);
    for (const record of valid)
      for (const path of paths(record))
        for (const bad of BAD_VALUES) {
          try {
            validator(withValue(record, path, bad) as never);
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (!(error instanceof Error) || !message.startsWith('invalid-'))
              crashes.push(`${name}@${path.join('.')}: ${message}`);
          }
        }
    // A non-record and an empty record are refused by name.
    for (const bad of [null, 7, 'x', [], {}])
      try {
        validator(bad as never);
        crashes.push(`${name}: accepted ${JSON.stringify(bad)}`);
      } catch (error) {
        if (!(error instanceof Error) || !error.message.startsWith('invalid-'))
          crashes.push(`${name}: ${String(error)}`);
      }
  }
  return { matched, crashes };
}
