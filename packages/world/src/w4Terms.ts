/**
 * The W4 contract part of a town definition (W4 Wave 0, RFC W4 §6 S1–S2).
 *
 * One optional `w4` key beside `w1`…`w3`; every earlier definition serializes byte-for-byte
 * because the key is absent. The part aggregates the three block clause files: `w4.banking`
 * (`w4BankingTerms.ts`, block Ⅰ), `w4.metro` (`w4MetroTerms.ts`, block Ⅱ) and `w4.brain`
 * (`w4BrainTerms.ts`, block Ⅲ). Each block owns its file and only appends optional fields; this
 * aggregator does not change again during W4.
 *
 * Composition and cross-part checks only. The mechanism behind each clause is code plus a policy
 * version the owning block supplies.
 */
import type { W3Terms } from './w3Terms';
import { assertW4BankingTerms, w4BankingNamedGoods, type W4BankingTerms } from './w4BankingTerms';
import { assertW4MetroTerms, w4MetroNamedGoods, type W4MetroTerms } from './w4MetroTerms';
import { assertW4BrainTerms, type W4BrainTerms } from './w4BrainTerms';

export * from './w4BankingTerms';
export * from './w4MetroTerms';
export * from './w4BrainTerms';

/** The whole W4 part. Every block clause is optional; absence is the feature-off state. */
export type W4Terms = {
  readonly banking?: W4BankingTerms;
  readonly metro?: W4MetroTerms;
  readonly brain?: W4BrainTerms;
};

export const W4_TERM_BLOCKS = [
  'banking',
  'metro',
  'brain',
] as const satisfies readonly (keyof W4Terms)[];

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Throws `invalid-w4-terms:<block>:<detail>` (the definition adds `invalid-town-definition:w4:`). */
export function assertW4Terms(terms: W4Terms): void {
  if (!isRecord(terms)) throw new Error('invalid-w4-terms:shape');
  for (const key of Object.keys(terms))
    if (!(W4_TERM_BLOCKS as readonly string[]).includes(key))
      throw new Error(`invalid-w4-terms:unknown:${key}`);
  const part = (name: string, assert: () => void) => {
    try {
      assert();
    } catch (error) {
      throw new Error(
        `invalid-w4-terms:${name}:${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };
  if (terms.banking !== undefined) part('banking', () => assertW4BankingTerms(terms.banking!));
  if (terms.metro !== undefined) part('metro', () => assertW4MetroTerms(terms.metro!));
  if (terms.brain !== undefined) part('brain', () => assertW4BrainTerms(terms.brain!));
}

/** Every good the W4 clauses name, for the definition's named-good check. */
export function w4NamedGoods(terms: W4Terms): string[] {
  return [
    ...(terms.banking === undefined ? [] : w4BankingNamedGoods(terms.banking)),
    ...(terms.metro === undefined ? [] : w4MetroNamedGoods(terms.metro)),
  ];
}

/**
 * What crosses the W4 and W3 parts, as failure details (empty: consistent). Tax collection
 * assesses constitution bases, so it needs the constitution; a district office is a scoped
 * constitution `institution` over a functional district, so both must exist and agree; and
 * insolvency v2 and bank resolution build on the W3 procedure.
 */
export function w4CrossPartFailures(w4: W4Terms, w3: W3Terms | undefined): string[] {
  const failures: string[] = [];
  const tax = w4.metro?.tax;
  if (tax !== undefined && w3?.constitution === undefined)
    failures.push('tax:constitution-required');
  const offices = w4.metro?.districtAdmin?.offices ?? [];
  if (offices.length > 0) {
    const districts = new Set(
      (w3?.districts?.districts ?? []).map((district) => district.districtId),
    );
    const components = new Map(
      (w3?.constitution?.openingComponents ?? []).map((component) => [
        component['componentId'] as string,
        component as {
          readonly kind?: string;
          readonly scope?: { readonly districtId?: string };
        },
      ]),
    );
    for (const office of offices) {
      if (!districts.has(office.districtId))
        failures.push(`districtAdmin:unknown-district:${office.districtId}`);
      const component = components.get(office.componentId);
      if (
        component === undefined ||
        component.kind !== 'institution' ||
        component.scope?.districtId !== office.districtId
      )
        failures.push(`districtAdmin:scoped-institution-required:${office.officeId}`);
    }
  }
  if (w4.banking?.bankResolution !== undefined && w3?.insolvency === undefined)
    failures.push('insolvency:w3-procedure-required');
  return failures;
}
