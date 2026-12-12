/**
 * Block Ⅱ's real bindings of three frozen W3 ports (RFC W3 §7, §8).
 *
 * - `LandFundPort`: the dedicated land fund's committed balance in the `w3Property` slice.
 * - `PropertyPort`: the property registry (one holder per property, a lien blocks a transfer).
 * - `CompositeExecutabilityPort`: the composite re-check (law, conservation, bounds, T11).
 *
 * The final merge composes these into `w3PortBindings.ts` beside the other blocks' bindings. Every
 * binding reads committed state only.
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
