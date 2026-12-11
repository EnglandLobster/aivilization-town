/**
 * `district-administration-v1`: the district office's decisions (W4 block Ⅱ, RFC W4 §1 D13).
 *
 * Pure functions over a `DistrictOffice`. An office acts only through its holders, only with the
 * acts its terms list, and only on a subject inside its own district; it never taxes. Its budget is
 * what the treasury appropriates by the constitution's procedure (the scoped institution's enacted
 * budget, one twelfth a month), paid only from what the treasury actually holds. A holder must live
 * in the district: an objective, committed qualification (HL3), never a judgement.
 */
import {
  DISTRICT_ADMINISTRATION_VERSION,
  DISTRICT_OFFICE_ACTS,
  type DistrictOffice,
  type DistrictOfficeAct,
  type DistrictOfficeTerms,
} from './contracts';

export type DistrictDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const accept = <T>(value: T): DistrictDecision<T> => ({ accepted: true, value });
const refuse = <T>(reason: string): DistrictDecision<T> => ({ accepted: false, reason });

/** Acts that would need a power to tax: a district office never holds one (D13). */
const TAX_ACTS = new Set(['set-tax', 'tax', 'levy', 'assess-tax']);

/** The office as founded: its opening holders kept only if they live in the district. */
export function openDistrictOffice(input: {
  readonly terms: DistrictOfficeTerms;
  readonly holderIds: readonly string[];
  readonly residesInDistrict: (residentId: string) => boolean;
}): DistrictOffice {
  return {
    version: DISTRICT_ADMINISTRATION_VERSION,
    officeId: input.terms.officeId,
    districtId: input.terms.districtId,
    budgetBalance: 0,
    holderIds: [...new Set(input.holderIds)]
      .filter((id) => input.residesInDistrict(id))
      .slice(0, input.terms.seats)
      .sort(),
  };
}

/** One public act inside the office's own district. */
export function decideDistrictAct(input: {
  readonly office: DistrictOffice;
  readonly terms: DistrictOfficeTerms;
  readonly actorId: string;
  readonly act: string;
  /** The district the act's subject lies in (`undefined`: the subject is not in any district). */
  readonly subjectDistrictId: string | undefined;
  /** The holder still lives in the district (checked at every act, not only when seated). */
  readonly actorResidesInDistrict: boolean;
  /** What the act spends from the office budget (a fee or roster cost; 0 for a record). */
  readonly cost?: number;
}): DistrictDecision<{ readonly act: DistrictOfficeAct; readonly cost: number }> {
  if (TAX_ACTS.has(input.act)) return refuse('district:no-tax-power');
  if (!(DISTRICT_OFFICE_ACTS as readonly string[]).includes(input.act))
    return refuse('district:unknown-act');
  const act = input.act as DistrictOfficeAct;
  if (!input.office.holderIds.includes(input.actorId) || !input.actorResidesInDistrict)
    return refuse('district:not-an-office-holder');
  if (!input.terms.acts.includes(act)) return refuse('district:act-not-granted');
  if (input.subjectDistrictId !== input.office.districtId) return refuse('district:out-of-scope');
  const cost = Math.max(0, input.cost ?? 0);
  if (Math.round(cost * 100) > Math.round(input.office.budgetBalance * 100))
    return refuse('district:budget-exhausted');
  return accept({ act, cost: Math.round(cost * 100) / 100 });
}

/**
 * The month's appropriation: the scoped institution's enacted annual budget ÷ 12, paid only from
 * what the treasury holds (a partial payment is the rest of the treasury, never an overdraft).
 */
export function decideDistrictAppropriation(input: {
  readonly office: DistrictOffice;
  readonly annualBudget: number;
  readonly treasury: number;
  readonly alreadyAppropriated: boolean;
}): DistrictDecision<{ readonly amount: number }> {
  if (input.alreadyAppropriated) return refuse('district:already-appropriated');
  const monthly = Math.round((Math.max(0, input.annualBudget) * 100) / 12);
  const available = Math.max(0, Math.floor(input.treasury * 100));
  const cents = Math.min(monthly, available);
  if (cents <= 0) return refuse('district:budget-exhausted');
  return accept({ amount: cents / 100 });
}

export function withBudget(office: DistrictOffice, delta: number): DistrictOffice {
  return {
    ...office,
    budgetBalance: Math.round((office.budgetBalance + delta) * 100) / 100,
  };
}
