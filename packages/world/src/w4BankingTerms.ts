/**
 * W4 block Ⅰ's definition clauses: `w4.banking` (W4 Wave 0, RFC W4 §3 and §6 S2).
 *
 * The regulator (the outside central bank's parameters), the bank charter, the liquidity window,
 * deposit insurance, bank resolution, pledge enforcement and insolvency v2. Every sub-clause is
 * optional; a banking clause other than pledge enforcement needs the regulator beside it. Block Ⅰ
 * owns this file after Wave 0 and only appends optional fields.
 */
import {
  assertBankRegulatorTerms,
  assertBankResolutionTerms,
  assertCommercialBankCharterTerms,
  assertDepositInsuranceTerms,
  assertInsolvencyProcedureV2Terms,
  assertLiquidityWindowTerms,
  assertPledgeEnforcementTerms,
  type BankRegulatorTerms,
  type BankResolutionTerms,
  type CommercialBankCharterTerms,
  type DepositInsuranceTerms,
  type InsolvencyProcedureV2Terms,
  type LiquidityWindowTerms,
  type PledgeEnforcementTerms,
} from '@aivilization/credit';

export type W4BankingTerms = {
  /** `w4.banking.regulator`: external parameters no constitution component can reach (D1). */
  readonly regulator?: BankRegulatorTerms;
  readonly bank?: CommercialBankCharterTerms;
  readonly liquidity?: LiquidityWindowTerms;
  readonly depositInsurance?: DepositInsuranceTerms;
  readonly bankResolution?: BankResolutionTerms;
  readonly pledgeEnforcement?: PledgeEnforcementTerms;
  readonly insolvencyV2?: InsolvencyProcedureV2Terms;
};

export const W4_BANKING_KEYS = [
  'regulator',
  'bank',
  'liquidity',
  'depositInsurance',
  'bankResolution',
  'pledgeEnforcement',
  'insolvencyV2',
] as const satisfies readonly (keyof W4BankingTerms)[];

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Throws `<sub-clause>:<detail>`; the caller prefixes `invalid-w4-terms:banking:`. */
export function assertW4BankingTerms(terms: W4BankingTerms): void {
  if (!isRecord(terms)) throw new Error('shape');
  for (const key of Object.keys(terms))
    if (!(W4_BANKING_KEYS as readonly string[]).includes(key)) throw new Error(`unknown:${key}`);
  const part = (name: string, assert: () => void) => {
    try {
      assert();
    } catch (error) {
      throw new Error(`${name}:${error instanceof Error ? error.message : String(error)}`);
    }
  };
  if (terms.regulator !== undefined)
    part('regulator', () => assertBankRegulatorTerms(terms.regulator!));
  if (terms.bank !== undefined) part('bank', () => assertCommercialBankCharterTerms(terms.bank!));
  if (terms.liquidity !== undefined)
    part('liquidity', () => assertLiquidityWindowTerms(terms.liquidity!));
  if (terms.depositInsurance !== undefined)
    part('depositInsurance', () => assertDepositInsuranceTerms(terms.depositInsurance!));
  if (terms.bankResolution !== undefined)
    part('bankResolution', () => assertBankResolutionTerms(terms.bankResolution!));
  if (terms.pledgeEnforcement !== undefined)
    part('pledgeEnforcement', () => assertPledgeEnforcementTerms(terms.pledgeEnforcement!));
  if (terms.insolvencyV2 !== undefined)
    part('insolvencyV2', () => assertInsolvencyProcedureV2Terms(terms.insolvencyV2!));
  // A commercial bank is regulated from outside: every bank clause names the regulator beside it.
  if (
    terms.regulator === undefined &&
    (terms.bank !== undefined ||
      terms.liquidity !== undefined ||
      terms.depositInsurance !== undefined ||
      terms.bankResolution !== undefined)
  )
    throw new Error('regulator-required');
}

/** Goods the banking clauses name (none in Wave 0). */
export function w4BankingNamedGoods(terms: W4BankingTerms): string[] {
  void terms;
  return [];
}
