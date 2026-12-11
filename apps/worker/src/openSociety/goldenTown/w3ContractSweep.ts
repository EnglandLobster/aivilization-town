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
  assertCompositePricingTerms,
  assertExternalDebtRateLaw,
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
  assertDevelopmentPermit,
  assertGrantableParcel,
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
  assertDevelopmentPermit: (value: never) => assertDevelopmentPermit(value),
  assertGrantableParcel,
  assertCompositePricingTerms,
  assertExternalDebtRateLaw,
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
    const copy: unknown[] = [...(root as unknown[])];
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

/** One W3 operation call: the runtime's unified dispatch over a fixed committed state. */
export type W3OperationCall = (
  actorId: string,
  operation: string,
  payload: Record<string, unknown>,
) => { readonly kind: string; readonly reason?: string } | undefined;

/**
 * Call every operation with payloads mixing real committed ids and wrong values, as every actor.
 * Returns the throws (must be empty) and the distinct refusal names seen.
 */
export function sweepW3Operations(input: {
  readonly operations: readonly { readonly name: string; readonly payload?: string }[];
  readonly actors: readonly string[];
  readonly ids: readonly string[];
  readonly call: W3OperationCall;
}): {
  readonly throws: readonly string[];
  readonly reasons: ReadonlySet<string>;
  readonly calls: number;
} {
  const values: unknown[] = [
    ...input.ids,
    0,
    -5,
    1,
    250,
    1e9,
    2.5,
    true,
    false,
    [],
    [input.ids[0]],
  ];
  const throws: string[] = [];
  const reasons = new Set<string>();
  let calls = 0;
  for (const operation of input.operations) {
    const fields = [...(operation.payload ?? '').matchAll(/"([A-Za-z]+)"\??:/gu)].map(
      (match) => match[1]!,
    );
    const base = Object.fromEntries(
      fields.map((field, index) => [field, input.ids[index % input.ids.length]]),
    );
    const payloads: Record<string, unknown>[] = [base];
    for (const field of fields)
      for (const value of values) payloads.push({ ...base, [field]: value });
    for (const actorId of input.actors)
      for (const payload of payloads) {
        calls += 1;
        try {
          const outcome = input.call(actorId, operation.name, payload);
          if (outcome?.kind === 'refused') {
            if ((outcome.reason ?? '').length === 0)
              throws.push(`${operation.name}: unnamed refusal`);
            reasons.add(outcome.reason!);
          }
        } catch (error) {
          throws.push(
            `${operation.name}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
  }
  return { throws, reasons, calls };
}

/**
 * The v5 read side never throws on a malformed committed payload: every W3 event (two per type)
 * has each field removed or nulled in turn, and its block translator must still recognize it.
 */
export function sweepW3Translators(
  events: readonly { readonly type: string; readonly payload: unknown }[],
  /** The v5 W3 translator; the test passes it in, write-side modules never import the read side. */
  translateW3Fact: (input: {
    readonly type: string;
    readonly payload: Record<string, unknown>;
    readonly at: number;
    readonly eventIndex: number;
  }) => { readonly recognized: boolean } | undefined,
): { readonly throws: readonly string[]; readonly types: number } {
  const perType = new Map<string, number>();
  const throws: string[] = [];
  for (const event of events) {
    const seen = perType.get(event.type) ?? 0;
    const probe = translateW3Fact({ type: event.type, payload: {}, at: 0, eventIndex: 0 });
    if (probe === undefined || seen >= 2) continue;
    perType.set(event.type, seen + 1);
    for (const path of paths(event.payload))
      for (const bad of [undefined, null, 'x', -1]) {
        try {
          const result = translateW3Fact({
            type: event.type,
            payload: withValue(event.payload, path, bad) as Record<string, unknown>,
            at: 1,
            eventIndex: 0,
          });
          if (result?.recognized !== true) throws.push(`${event.type}: not recognized`);
        } catch (error) {
          throws.push(`${event.type}@${path.join('.')}: ${String(error)}`);
        }
      }
  }
  return { throws, types: perType.size };
}
