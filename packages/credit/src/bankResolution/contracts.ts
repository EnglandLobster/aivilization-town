/**
 * `bank-resolution-v1`: resolving a failed commercial bank (W4 Wave 0, RFC W4 §1 D7).
 *
 * Two filing paths: any creditor with a default fact (the W3 path), or the upper supervisor when an
 * objective trigger is committed (month-end `CAR < CAR_res`, negative equity, or a defaulted
 * window draw). A sitting judge still accepts; acceptance stays recovery, suspends the officers'
 * grants and appoints an `adjudicated` administrator in one commit. The tool is purchase and
 * assumption (the deposit book and its assets sold at a judicial auction) or a payout liquidation.
 *
 * Types, version constants and structural validators only.
 */
import type { Cents } from '../commercialBank/contracts';
import { isCents, isName, isRecord, isTime, isList } from '../commercialBank/shape';

export const BANK_RESOLUTION_VERSION = 'bank-resolution-v1' as const;
export type BankResolutionVersion = typeof BANK_RESOLUTION_VERSION;

/** The two resolution tools (D7). */
export const BANK_RESOLUTION_TOOLS = ['purchase-and-assumption', 'payout-liquidation'] as const;
export type BankResolutionTool = (typeof BANK_RESOLUTION_TOOLS)[number];

/** The objective triggers on which the upper supervisor files (D7). */
export const BANK_RESOLUTION_TRIGGERS = [
  'capital-below-resolution-line',
  'negative-equity',
  'liquidity-window-default',
  'creditor-default-fact',
] as const;
export type BankResolutionTrigger = (typeof BANK_RESOLUTION_TRIGGERS)[number];

/** The filer: a named creditor, or the supervisor acting on an objective trigger. */
export const BANK_RESOLUTION_FILERS = ['creditor', 'upper-supervisor'] as const;
export type BankResolutionFiler = (typeof BANK_RESOLUTION_FILERS)[number];

/** `w4.bankResolution`: the resolution's terms. */
export type BankResolutionTerms = {
  readonly version: typeof BANK_RESOLUTION_VERSION;
  readonly tools: readonly BankResolutionTool[];
  /** The supervisor's filing identity (an outside party, never a resident). */
  readonly supervisorId: string;
  /** Minimum days a P&A auction lot stays listed. */
  readonly auctionWindowDays: number;
};

/** The resolution case: a layer over the W3 insolvency case (RFC W4 §4). */
export type BankResolutionCase = {
  readonly version: typeof BANK_RESOLUTION_VERSION;
  readonly resolutionId: string;
  readonly bankId: string;
  readonly insolvencyCaseId?: string;
  readonly filer: BankResolutionFiler;
  readonly trigger: BankResolutionTrigger;
  readonly factRefs: readonly string[];
  readonly tool?: BankResolutionTool;
  /** The insured shortfall the fund covered at least cost (P&A) or paid out. */
  readonly insuredShortfallCents?: Cents;
  readonly filedAt: number;
  readonly status: 'filed' | 'accepted' | 'assumed' | 'paid-out' | 'closed';
};

/** Throws `invalid-bank-resolution-terms:<detail>`. */
export function assertBankResolutionTerms(terms: BankResolutionTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-bank-resolution-terms:shape');
  if (terms.version !== BANK_RESOLUTION_VERSION)
    throw new Error('invalid-bank-resolution-terms:version');
  if (
    !isList(terms.tools) ||
    terms.tools.length === 0 ||
    new Set(terms.tools).size !== terms.tools.length ||
    !terms.tools.every((tool) => (BANK_RESOLUTION_TOOLS as readonly string[]).includes(tool))
  )
    throw new Error('invalid-bank-resolution-terms:tools');
  if (!isName(terms.supervisorId)) throw new Error('invalid-bank-resolution-terms:supervisor');
  if (!Number.isSafeInteger(terms.auctionWindowDays) || terms.auctionWindowDays < 1)
    throw new Error('invalid-bank-resolution-terms:auction-window');
}

/** Throws `invalid-bank-resolution-case:<detail>`. */
export function assertBankResolutionCase(record: BankResolutionCase): void {
  if (!isRecord(record)) throw new Error('invalid-bank-resolution-case:shape');
  if (record.version !== BANK_RESOLUTION_VERSION)
    throw new Error('invalid-bank-resolution-case:version');
  if (!isName(record.resolutionId) || !isName(record.bankId))
    throw new Error('invalid-bank-resolution-case:identity');
  if (!(BANK_RESOLUTION_FILERS as readonly string[]).includes(record.filer))
    throw new Error('invalid-bank-resolution-case:filer');
  if (!(BANK_RESOLUTION_TRIGGERS as readonly string[]).includes(record.trigger))
    throw new Error('invalid-bank-resolution-case:trigger');
  // A supervisor files only on an objective trigger; a creditor only on a default fact.
  if ((record.filer === 'creditor') !== (record.trigger === 'creditor-default-fact'))
    throw new Error('invalid-bank-resolution-case:filer-trigger');
  if (!isList(record.factRefs) || record.factRefs.length === 0 || !record.factRefs.every(isName))
    throw new Error('invalid-bank-resolution-case:facts');
  if (
    record.tool !== undefined &&
    !(BANK_RESOLUTION_TOOLS as readonly string[]).includes(record.tool)
  )
    throw new Error('invalid-bank-resolution-case:tool');
  if (record.insuredShortfallCents !== undefined && !isCents(record.insuredShortfallCents))
    throw new Error('invalid-bank-resolution-case:shortfall');
  if (!isTime(record.filedAt)) throw new Error('invalid-bank-resolution-case:filed-at');
  if (!['filed', 'accepted', 'assumed', 'paid-out', 'closed'].includes(record.status))
    throw new Error('invalid-bank-resolution-case:status');
}
