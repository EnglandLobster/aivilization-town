/**
 * `patents-v1` at the world boundary (RFC W3 §4 D9, invariants 2, 8, 9).
 *
 * A filing publishes the full specification, pays the definition's fee to the treasury and starts a
 * term no longer than the ceiling; expiry is a cadence fact that moves the patent to the public
 * domain. Licences are voluntary two-party agreements (the consent gate runs before this); a fixed
 * fee is paid at grant, a per-unit fee with each committed production run. Nothing here blocks an
 * unlicensed run: the holder may sue with the committed infringing runs, and a sitting judge awards
 * at most their committed value. The code never fines, counts or punishes on its own.
 */
import {
  decidePatentFiling,
  decidePatentLicense,
  decidePatentRuling,
  decidePatentSuit,
  duePatentExpiries,
  emptyPatentLedger,
  patentInForce,
  type InfringingSale,
  type PatentLedgerState,
  type PatentLicense,
  type PatentTerms,
} from '@aivilization/knowledge';
import type { WorldProjection } from '../projection';
import { w3PropertyStateOf } from '../w3PropertyApplierState';
import { compositesOf } from './composite';
import { registryStateOf } from '../w2bProjection';
import {
  balancedTransaction,
  propertyPartyAccount,
  propertyPartyBalance,
  round2,
  TREASURY_ACCOUNT,
  w3Accepted,
  w3Refused,
  type W3PropertyHandlerResult,
} from './property';

export function patentsOf(projection: WorldProjection): PatentLedgerState {
  return w3PropertyStateOf(projection).patents ?? emptyPatentLedger();
}

/** The registrant of a registered artifact (a composite or a W2b variant). */
export function artifactRegistrant(
  projection: WorldProjection,
  artifactId: string,
): string | undefined {
  return (
    compositesOf(projection).records[artifactId]?.registrantId ??
    registryStateOf(projection)?.registry.records[artifactId]?.registrantId
  );
}

export function handlePatentFile(input: {
  readonly projection: WorldProjection;
  readonly terms: PatentTerms;
  readonly patentId: string;
  readonly artifactId: string;
  readonly applicantId: string;
  readonly termMs: number;
  readonly at: number;
}): W3PropertyHandlerResult {
  const decision = decidePatentFiling({
    state: patentsOf(input.projection),
    terms: input.terms,
    patentId: input.patentId,
    artifactId: input.artifactId,
    applicantId: input.applicantId,
    registrantId: artifactRegistrant(input.projection, input.artifactId),
    termMs: input.termMs,
    at: input.at,
  });
  if (!decision.accepted) return w3Refused(decision.reason);
  const fee = input.terms.filingFee;
  if ((propertyPartyBalance(input.projection, input.applicantId) ?? 0) + 1e-9 < fee)
    return w3Refused('patent:fee-unpaid');
  const transaction = balancedTransaction(`${input.patentId}:fee`, 'patent-filing', [
    { account: propertyPartyAccount(input.projection, input.applicantId), amount: -fee },
    { account: TREASURY_ACCOUNT, amount: fee },
  ]);
  return w3Accepted(
    [
      {
        type: 'PatentGranted',
        payload: { grant: decision.value, ...(transaction === undefined ? {} : { transaction }) },
      },
    ],
    { patentId: input.patentId, expiresAt: decision.value.expiresAt, published: true },
  );
}

export function handlePatentLicense(input: {
  readonly projection: WorldProjection;
  readonly license: PatentLicense;
}): W3PropertyHandlerResult {
  const decision = decidePatentLicense({
    state: patentsOf(input.projection),
    license: input.license,
  });
  if (!decision.accepted) return w3Refused(decision.reason);
  const license = decision.value;
  let transaction;
  if (license.feeKind === 'fixed' && license.fee > 0) {
    if ((propertyPartyBalance(input.projection, license.licenseeId) ?? 0) + 1e-9 < license.fee)
      return w3Refused('patent:licensee-cannot-pay');
    transaction = balancedTransaction(`${license.licenseId}:fee`, 'patent-license', [
      { account: propertyPartyAccount(input.projection, license.licenseeId), amount: -license.fee },
      { account: propertyPartyAccount(input.projection, license.licensorId), amount: license.fee },
    ]);
  }
  return w3Accepted(
    [
      {
        type: 'PatentLicensed',
        payload: { license, ...(transaction === undefined ? {} : { transaction }) },
      },
    ],
    { licenseId: license.licenseId },
  );
}

/** The committed runs of a patented composite a defendant made in force without a licence. */
export function infringingRuns(
  projection: WorldProjection,
  patentId: string,
  defendantId: string,
): readonly InfringingSale[] {
  const patent = patentsOf(projection).patents[patentId];
  if (patent === undefined) return [];
  const runs = Object.values(w3PropertyStateOf(projection).production?.runs ?? {});
  return runs
    .filter(
      (run) =>
        run.specificationId === patent.grant.artifactId &&
        run.producerId === defendantId &&
        run.licenseId === undefined &&
        run.at >= patent.grant.filedAt &&
        run.at < patent.grant.expiresAt,
    )
    .map((run) => ({ factId: run.runId, amount: run.outputValue }))
    .sort((left, right) => (left.factId < right.factId ? -1 : 1));
}

export function handlePatentSuitFile(input: {
  readonly projection: WorldProjection;
  readonly suitId: string;
  readonly patentId: string;
  readonly holderId: string;
  readonly defendantId: string;
  /** Cited run ids; each must be a committed infringing run of this defendant. */
  readonly runIds: readonly string[];
  readonly at: number;
}): W3PropertyHandlerResult {
  const infringing = infringingRuns(input.projection, input.patentId, input.defendantId);
  const byId = new Map(infringing.map((sale) => [sale.factId, sale]));
  const cited: InfringingSale[] = [];
  for (const runId of input.runIds) {
    const sale = byId.get(runId);
    if (sale === undefined) return w3Refused(`patent:not-an-infringing-fact:${runId}`);
    cited.push(sale);
  }
  const decision = decidePatentSuit({
    state: patentsOf(input.projection),
    suitId: input.suitId,
    patentId: input.patentId,
    holderId: input.holderId,
    defendantId: input.defendantId,
    sales: cited,
    at: input.at,
  });
  if (!decision.accepted) return w3Refused(decision.reason);
  return w3Accepted([{ type: 'PatentSuitFiled', payload: { suit: decision.value } }], {
    suitId: input.suitId,
    ceiling: round2(cited.reduce((sum, sale) => sum + sale.amount, 0)),
  });
}

/**
 * A sitting judge's ruling. The award is paid from the defendant's balance to the holder; what the
 * defendant cannot pay stays an unpaid judgment (an ordinary claim), never minted.
 */
export function handlePatentRuling(input: {
  readonly projection: WorldProjection;
  readonly suitId: string;
  readonly judgeId: string;
  readonly judgeSitting: boolean;
  readonly award: number;
  readonly at: number;
}): W3PropertyHandlerResult {
  const suit = patentsOf(input.projection).suits[input.suitId];
  const decision = decidePatentRuling({
    suit,
    judgeId: input.judgeId,
    judgeSitting: input.judgeSitting,
    award: input.award,
    at: input.at,
  });
  if (!decision.accepted) return w3Refused(decision.reason);
  const ruled = decision.value;
  const paid = round2(
    Math.min(
      ruled.award ?? 0,
      Math.max(0, propertyPartyBalance(input.projection, ruled.defendantId) ?? 0),
    ),
  );
  const transaction =
    paid > 0
      ? balancedTransaction(`${input.suitId}:award`, 'patent-infringement-award', [
          { account: propertyPartyAccount(input.projection, ruled.defendantId), amount: -paid },
          { account: propertyPartyAccount(input.projection, ruled.holderId), amount: paid },
        ])
      : undefined;
  return w3Accepted(
    [
      {
        type: 'PatentSuitRuled',
        payload: { suit: ruled, ...(transaction === undefined ? {} : { transaction }) },
      },
    ],
    { suitId: input.suitId, award: ruled.award, paid, unpaid: round2((ruled.award ?? 0) - paid) },
  );
}

/** The expiry facts due in `(from, to]`: each patent moves to the public domain at its instant. */
export function patentExpiryFacts(
  projection: WorldProjection,
  from: number,
  to: number,
): readonly {
  readonly type: 'PatentExpired';
  readonly payload: { patentId: string; at: number };
}[] {
  return duePatentExpiries(patentsOf(projection), from, to).map((due) => ({
    type: 'PatentExpired' as const,
    payload: { patentId: due.patentId, at: due.at },
  }));
}

export { patentInForce };
