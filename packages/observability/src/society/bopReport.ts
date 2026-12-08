/**
 * `bop-report-v1`: the balance-of-payments report shape.
 *
 * The report is a fold over boundary flows (`ObservationBoundaryFlowFact`), never a second ledger
 * and never a new money supply. A boundary flow is any accounting entry with one side inside the
 * circulating money set and the other outside it; the town's circulating set is the write side's,
 * and the ACL maps it. So the identity the report must show is structural:
 *
 *   change in money supply = boundary net inflow + monetary-authority net injection
 *
 * - **A closed classification.** Every flow falls in exactly one of `goods`, `services`,
 *   `transfers`, `market-spread-and-fees`, `monetary-authority`. Anything else is `unclassified`
 *   and counted, never folded into a neighbour; a nonzero count is a finding.
 * - **The monetary authority is one named line.** A mint or a burn is shown separately and is
 *   included in the totals, so the report adds up without pretending minting is trade.
 * - **A window, not a snapshot.** The same facts folded over another window give another report;
 *   the report says which window it covers and which town definition produced it.
 */
import { BOP_FLOW_CATEGORIES, BOP_FLOW_DIRECTIONS } from './sectors';
import type { BopFlowCategory, BopFlowDirection } from './sectors';
import type { ObservationFactSource } from './observationFacts';
import {
  checked,
  expectArray,
  expectEnum,
  expectNumber,
  expectRecord,
  expectString,
  optionalString,
} from './validation';

export const BOP_REPORT_VERSION = 'bop-report-v1' as const;
export type BopReportVersion = typeof BOP_REPORT_VERSION;

/** The evidence a balance-of-payments report may claim; a script never becomes a live run. */
export const BOP_REPORT_EVIDENCE = ['scripted-town', 'live-town', 'replay'] as const;
export type BopReportEvidence = (typeof BOP_REPORT_EVIDENCE)[number];

/** One aggregated line: a direction, a category and, for goods, a commodity. */
export type BopFlowLine = {
  readonly direction: BopFlowDirection;
  readonly category: BopFlowCategory;
  /** Positive magnitude in the town's currency; `direction` carries the sign. */
  readonly amount: number;
  readonly count: number;
  readonly commodity?: string;
};

export type BopCategoryTotal = {
  readonly category: BopFlowCategory;
  readonly credits: number;
  readonly debits: number;
  readonly net: number;
};

export type BopReport = {
  readonly contract: BopReportVersion;
  readonly source: ObservationFactSource;
  readonly evidence: BopReportEvidence;
  readonly window: { readonly from: number; readonly to: number };
  readonly currency: string;
  readonly flows: readonly BopFlowLine[];
  readonly totals: {
    readonly credits: number;
    readonly debits: number;
    readonly net: number;
    /** Every category, in the closed set's order, so a reader can see a zero too. */
    readonly byCategory: readonly BopCategoryTotal[];
  };
  /** Minting and burning: reported on its own line and included in `totals`. */
  readonly monetaryAuthority: {
    readonly injections: number;
    readonly withdrawals: number;
    readonly net: number;
  };
  readonly unclassified: {
    readonly count: number;
    readonly amount: number;
    /** The outside accounts the classifier could not place; empty when the count is 0. */
    readonly accounts: readonly string[];
  };
  readonly reconciliation: {
    readonly moneySupplyChange: number;
    readonly boundaryNet: number;
    readonly monetaryAuthorityNet: number;
    /** What the identity leaves unexplained: must be 0 in a reconciled window. */
    readonly residual: number;
    readonly reconciled: boolean;
  };
};

function flowLine(value: unknown, path: string): BopFlowLine {
  const record = expectRecord(value, path);
  expectEnum(record, 'direction', path, BOP_FLOW_DIRECTIONS);
  expectEnum(record, 'category', path, BOP_FLOW_CATEGORIES);
  expectNumber(record, 'amount', path, { minimum: 0 });
  expectNumber(record, 'count', path, { integer: true, minimum: 0 });
  optionalString(record, 'commodity', path, { nonEmpty: true });
  return checked<BopFlowLine>(record);
}

function categoryTotal(value: unknown, path: string): BopCategoryTotal {
  const record = expectRecord(value, path);
  expectEnum(record, 'category', path, BOP_FLOW_CATEGORIES);
  expectNumber(record, 'credits', path);
  expectNumber(record, 'debits', path);
  expectNumber(record, 'net', path);
  return checked<BopCategoryTotal>(record);
}

/**
 * Structural validation for a balance-of-payments report. Throws
 * `invalid-contract:<path>:<what>` on the first problem; unknown properties are accepted.
 */
export function parseBopReport(value: unknown): BopReport {
  const path = 'bop-report';
  const record = expectRecord(value, path);
  const contract = expectString(record, 'contract', path);
  if (contract !== BOP_REPORT_VERSION)
    throw new Error(`invalid-contract:${path}.contract:expected-${BOP_REPORT_VERSION}`);
  const source = expectRecord(record.source, `${path}.source`);
  expectString(source, 'simulationId', `${path}.source`, { nonEmpty: true });
  expectString(source, 'seed', `${path}.source`, { nonEmpty: true });
  expectString(source, 'manifestDigest', `${path}.source`, { nonEmpty: true });
  optionalString(source, 'definitionId', `${path}.source`, { nonEmpty: true });
  optionalString(source, 'definitionDigest', `${path}.source`, { nonEmpty: true });
  expectEnum(record, 'evidence', path, BOP_REPORT_EVIDENCE);
  const window = expectRecord(record.window, `${path}.window`);
  const from = expectNumber(window, 'from', `${path}.window`, { minimum: 0 });
  const to = expectNumber(window, 'to', `${path}.window`, { minimum: 0 });
  if (to < from) throw new Error(`invalid-contract:${path}.window:expected-to-at-or-after-from`);
  expectString(record, 'currency', path, { nonEmpty: true });
  expectArray(record, 'flows', path, flowLine);
  const totals = expectRecord(record.totals, `${path}.totals`);
  for (const key of ['credits', 'debits', 'net'] as const)
    expectNumber(totals, key, `${path}.totals`);
  expectArray(totals, 'byCategory', `${path}.totals`, categoryTotal);
  const authority = expectRecord(record.monetaryAuthority, `${path}.monetaryAuthority`);
  for (const key of ['injections', 'withdrawals', 'net'] as const)
    expectNumber(authority, key, `${path}.monetaryAuthority`);
  const unclassified = expectRecord(record.unclassified, `${path}.unclassified`);
  expectNumber(unclassified, 'count', `${path}.unclassified`, { integer: true, minimum: 0 });
  expectNumber(unclassified, 'amount', `${path}.unclassified`, { minimum: 0 });
  expectArray(unclassified, 'accounts', `${path}.unclassified`, (entry, entryPath) => {
    if (typeof entry !== 'string') throw new Error(`invalid-contract:${entryPath}:expected-string`);
    return entry;
  });
  const reconciliation = expectRecord(record.reconciliation, `${path}.reconciliation`);
  for (const key of [
    'moneySupplyChange',
    'boundaryNet',
    'monetaryAuthorityNet',
    'residual',
  ] as const)
    expectNumber(reconciliation, key, `${path}.reconciliation`);
  if (typeof reconciliation.reconciled !== 'boolean')
    throw new Error(`invalid-contract:${path}.reconciliation.reconciled:expected-boolean`);
  return checked<BopReport>(record);
}

/** True when the value is a valid report; never throws. */
export function isBopReport(value: unknown): value is BopReport {
  try {
    parseBopReport(value);
    return true;
  } catch {
    return false;
  }
}
