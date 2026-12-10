/**
 * Block Ⅱ's real bindings of three frozen W3 ports, plus its auction stand-in (RFC W3 §7, §8).
 *
 * - `LandFundPort`: the dedicated land fund's committed balance in the `w3Property` slice.
 * - `PropertyPort`: the property registry (one holder per property, a lien blocks a transfer).
 * - `CompositeExecutabilityPort`: the composite re-check (law, conservation, bounds, T11).
 *
 * The final merge composes these into `w3PortBindings.ts` beside the other blocks' bindings. Block
 * Ⅱ also needs a judicial auction for mortgage enforcement, which block Ⅰ owns; until the merge
 * binds block Ⅰ's real auction, `createMortgageLadderAuctionPort` answers the frozen
 * `JudicialAuctionPort` interface with the same public descending ladder the custody clause
 * describes (start, step, listing window, floor). Every binding reads committed state only.
 */
import type { JudicialAuctionReading, JudicialAuctionTerms } from '@aivilization/authority';
import type { CompositeInventionSpec } from '@aivilization/knowledge';
import type { WorldProjection } from './projection';
import type { CourtCustodyTerms, LandGrantTerms } from './w3Terms';
import type {
  CompositeExecutability,
  CompositeExecutabilityPort,
  JudicialAuctionPort,
  LandFundPort,
  PropertyPort,
} from './w3Ports';
import { landFundBalance, landFundIdOf } from './handlers/landGrant';
import { propertyRegistryOf, round2 } from './handlers/property';
import { compositeParentOf, compositeReview, type CompositeContext } from './handlers/composite';
import { mortgagesOf } from './handlers/mortgage';

export function createW3LandFundPort(
  projection: WorldProjection,
  terms: LandGrantTerms,
): LandFundPort {
  return {
    accountId: () => `public-service:${landFundIdOf(terms)}`,
    balanceOf: () => landFundBalance(projection, terms),
    isDedicated: () => true,
  };
}

export function createW3PropertyPort(projection: WorldProjection): PropertyPort {
  const registry = propertyRegistryOf(projection);
  return {
    recordFor: (request) => registry.records[request.propertyId],
    isTransferable: (propertyId) => {
      const record = registry.records[propertyId];
      return record !== undefined && record.liens.length === 0;
    },
    holderOf: (propertyId) => registry.records[propertyId]?.holderId,
  };
}

export function createW3CompositeExecutabilityPort(
  projection: WorldProjection,
  context: CompositeContext,
  quantities: Readonly<Record<string, number>> = {},
): CompositeExecutabilityPort {
  return {
    check: (request: {
      readonly specification: CompositeInventionSpec;
    }): CompositeExecutability => {
      const parents = [];
      for (const parent of request.specification.parents) {
        const resolved = compositeParentOf(projection, context, parent.artifactId);
        if (resolved === undefined) return { executable: false, ruleId: 'T2' };
        parents.push({ ...resolved.parent, quantity: quantities[parent.artifactId] ?? 1 });
      }
      const review = compositeReview(context, parents, request.specification.specificationId);
      return review.ok ? { executable: true } : { executable: false, ruleId: review.ruleId };
    },
  };
}

/**
 * The auction terms an enforced mortgage lists its collateral at: the last committed price of the
 * property (or the debt when nothing was ever paid for it) falling by the custody clause's step,
 * never below a tenth of the start. Pure data; the ladder is a function of time only.
 */
export function mortgageAuctionTerms(
  projection: WorldProjection,
  mortgageId: string,
  custody: Pick<CourtCustodyTerms, 'auctionStepBps' | 'minimumListingWindowMs'>,
): (JudicialAuctionTerms & { readonly listedAt: number }) | undefined {
  const record = mortgagesOf(projection).mortgages[mortgageId];
  if (record?.enforcement === undefined) return undefined;
  const last = propertyRegistryOf(projection).lastPrice[record.terms.collateralId]?.price;
  const start = round2(Math.max(last ?? 0, record.outstandingPrincipal, 1));
  return {
    version: 'court-custody-v1',
    auctionId: record.enforcement.auctionId,
    custodyId: `custody:auction:${record.enforcement.auctionId}`,
    assetKind: 'property',
    assetId: record.terms.collateralId,
    startingPrice: start,
    floorPrice: Math.max(0.01, round2(start / 10)),
    stepBps: custody.auctionStepBps,
    listingWindowMs: custody.minimumListingWindowMs,
    listedAt: record.enforcement.at,
  };
}

/** The ladder's reading at `at`: one step down per elapsed listing window, floored. */
export function ladderAuctionReading(
  terms: JudicialAuctionTerms & { readonly listedAt: number },
  at: number,
): JudicialAuctionReading {
  const steps = Math.max(0, Math.floor((at - terms.listedAt) / terms.listingWindowMs));
  let ask = terms.startingPrice;
  for (let step = 0; step < steps && ask > terms.floorPrice; step += 1)
    ask = round2((ask * (10_000 - terms.stepBps)) / 10_000);
  return {
    auctionId: terms.auctionId,
    status: steps === 0 ? 'listed' : 'lowered',
    askPrice: Math.max(terms.floorPrice, ask),
    listedAt: terms.listedAt,
  };
}

/** Block Ⅱ's stand-in for block Ⅰ's auction: every enforced mortgage's ladder at `at`. */
export function createMortgageLadderAuctionPort(
  projection: WorldProjection,
  custody: Pick<CourtCustodyTerms, 'auctionStepBps' | 'minimumListingWindowMs'>,
  at: number,
): JudicialAuctionPort {
  const byAuction = new Map<string, string>();
  for (const record of Object.values(mortgagesOf(projection).mortgages))
    if (record.enforcement !== undefined && record.status === 'enforced')
      byAuction.set(record.enforcement.auctionId, record.terms.mortgageId);
  return {
    readingFor: (auctionId) => {
      const mortgageId = byAuction.get(auctionId);
      if (mortgageId === undefined) return undefined;
      const terms = mortgageAuctionTerms(projection, mortgageId, custody);
      return terms === undefined ? undefined : ladderAuctionReading(terms, at);
    },
  };
}
