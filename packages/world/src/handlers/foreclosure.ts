/** What becomes of a pledged property when what it secured is not paid. */
import { refusal } from '@aivilization/sim-core';
import {
  decideEnforcedTransfer,
  PROPERTY_TRANSFER_VERSION,
  withShareMoved,
  type PropertyRecord,
} from '@aivilization/premises';
import type { WorldProjection } from '../projection';
import { propertyRegistryOf } from './property';

/**
 * A security right's foreclosure (agreements-v1): after a default the lien holder takes the title
 * in full satisfaction of what the right secured. The lien is released in the same fact; no money
 * moves in it and no price is recorded. A house the court sells goes to whoever bought it at
 * `soldForCents`; that money goes beside this fact (the worker's `mortgage/courtSale.ts`). Refused
 * when another lien is on it.
 */
export function handlePropertySecurityForeclosure(input: {
  readonly projection: WorldProjection;
  readonly propertyId: string;
  readonly lienId: string;
  /** Who takes the title: the security right's holder now (a claim may have been assigned). */
  readonly holderId: string;
  readonly transferId: string;
  readonly at: number;
  readonly soldForCents?: number;
}):
  | {
      readonly accepted: true;
      readonly type: 'PropertyTransferred' | 'PropertySharesChanged';
      readonly payload: unknown;
    }
  | { readonly accepted: false; readonly reason: string } {
  const registry = propertyRegistryOf(input.projection);
  const property = registry.records[input.propertyId];
  if (property === undefined)
    return { accepted: false, reason: refusal('property:unknown-property') };
  const lien = property.liens.find((entry) => entry.lienId === input.lienId);
  if (lien === undefined) return { accepted: false, reason: 'property:enforcing-lien-missing' };
  // A pledged share (按份共有): only that share goes to the lien holder, the lien with it.
  if (lien.shareOf !== undefined) {
    const moved = withShareMoved(property, lien.shareOf, [input.holderId], input.at);
    return {
      accepted: true,
      type: 'PropertySharesChanged',
      payload: {
        propertyId: input.propertyId,
        reason: 'foreclosure',
        record: { ...moved, liens: moved.liens.filter((entry) => entry.lienId !== lien.lienId) },
        fromId: lien.shareOf,
        toId: input.holderId,
        at: input.at,
      },
    };
  }
  const enforced = decideEnforcedTransfer({
    state: registry,
    propertyId: input.propertyId,
    enforcingLienId: input.lienId,
    buyerId: input.holderId,
    at: input.at,
  });
  if (!enforced.accepted) return { accepted: false, reason: enforced.reason };
  return {
    accepted: true,
    type: 'PropertyTransferred',
    payload: {
      transfer: {
        version: PROPERTY_TRANSFER_VERSION,
        transferId: input.transferId,
        propertyId: input.propertyId,
        sellerId: property.holderId,
        buyerId: input.holderId,
        price: input.soldForCents ?? 0,
        custodyId: `custody:foreclosure:${input.transferId}`,
        at: input.at,
      },
      record: enforced.value,
      transaction: {
        transactionId: `${input.transferId}:title`,
        reason: 'foreclosure',
        entries: [],
      },
      enforcement: {
        lienId: input.lienId,
        toLender: 0,
        toOwner: 0,
        shortfall: 0,
        ...(input.soldForCents === undefined ? { foreclosure: true as const } : {}),
      },
    },
  };
}
