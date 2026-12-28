/**
 * Verifiable loss facts for insurance, read straight from committed world events (`LossRecorded`
 * fires/work-injuries, `GoodsSpoiled` perishables lost at midnight, `ClinicFeeCharged` clinic fees).
 * Pure fold of events into small records; replay derives the exact same list.
 */
import {
  enterprisePartyId,
  propertyRegistryOf,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { closureInventoryValue } from '@aivilization/world';
import type { VerifiableLoss } from '@aivilization/agreements';

const priceOfGoods = (world: WorldProjection, commodity: string, quantity: number): number =>
  Math.round(closureInventoryValue(world, { [commodity]: quantity }));

export function verifiableLossesOf(
  world: WorldProjection,
  events: readonly WorldEvent[],
): VerifiableLoss[] {
  const out: VerifiableLoss[] = [];
  // Reserve the entitlement even when the public fund pays it later.
  const benefits = new Map<string, number>();
  for (const event of events)
    if (event.type === 'SocialInsuranceBenefitPaid') {
      const p = event.payload;
      if (p.kind === 'medical' || p.kind === 'work-injury' || p.kind === 'disability') {
        const key = event.commandId + '#' + p.residentId;
        benefits.set(key, (benefits.get(key) ?? 0) + p.benefitCents);
      }
    }
  for (const event of events) {
    if (event.type === 'LossRecorded') {
      const loss = event.payload.loss;
      const value = Math.round(loss.replacementValue);
      if (loss.cause === 'fire') {
        const subjects = new Set<string>();
        for (const p of loss.premises) {
          subjects.add(p.buildingId);
          for (const record of Object.values(propertyRegistryOf(world).records)) {
            if (record.parcelId === p.parcelId && record.rightKind === 'building-title')
              subjects.add(String(record.holderId));
          }
        }
        if (subjects.size > 0)
          out.push({
            id: `${loss.lossId}:fire`,
            kind: 'fire',
            subjectIds: [...subjects].sort(),
            at: loss.at,
            amountCents: value,
          });
      }
      const injuryCount = Math.max(1, loss.injuries.length);
      if (loss.cause === 'work-injury')
        for (const injury of loss.injuries)
          out.push({
            id: `${loss.lossId}:inj:${injury.residentId}`,
            kind: 'injury',
            subjectIds: [injury.residentId],
            at: loss.at,
            amountCents: Math.max(
              0,
              Math.floor(value / injuryCount) -
                (benefits.get(event.commandId + '#' + injury.residentId) ?? 0),
            ),
          });
      if (loss.inventory.length > 0 && loss.cause !== 'fire' && loss.cause !== 'work-injury') {
        const subjects = new Set<string>();
        for (const entry of loss.inventory) {
          subjects.add(entry.locationId);
          if (world.enterprises[entry.locationId] !== undefined) {
            subjects.add(enterprisePartyId(entry.locationId));
            subjects.add(String(world.enterprises[entry.locationId]!.ownerAgentId));
          }
        }
        out.push({
          id: `${loss.lossId}:goods`,
          kind: 'goods',
          subjectIds: [...subjects].sort(),
          at: loss.at,
          amountCents: value,
        });
      }
    } else if (event.type === 'GoodsSpoiled') {
      for (const item of event.payload.items) {
        const amountCents = priceOfGoods(world, item.commodity, item.quantity);
        if (!(amountCents > 0)) continue;
        const seller =
          item.holder === 'shelf'
            ? world.residentCommerce?.offers[item.id]?.sellerAccount
            : undefined;
        const subjectIds =
          item.holder === 'agent'
            ? [item.id]
            : item.holder === 'enterprise'
              ? [
                  item.id,
                  enterprisePartyId(item.id),
                  ...(world.enterprises[item.id] !== undefined
                    ? [String(world.enterprises[item.id]!.ownerAgentId)]
                    : []),
                ]
              : item.holder === 'entrusted'
                ? [item.ownerId ?? item.id]
                : seller === undefined
                  ? []
                  : seller.kind === 'enterprise'
                    ? [enterprisePartyId(seller.id), seller.id]
                    : [seller.id];
        if (subjectIds.length === 0) continue;
        out.push({
          id: `spoiled:${event.id}:${item.holder}:${item.id}:${item.commodity}`,
          kind: 'goods',
          subjectIds,
          at: event.occurredAt,
          amountCents,
        });
      }
    } else if (event.type === 'ClinicFeeCharged') {
      out.push({
        id: `clinic:${event.id}`,
        kind: 'illness',
        subjectIds: [event.payload.patientId],
        at: event.occurredAt,
        amountCents: Math.max(
          0,
          event.payload.amount -
            (benefits.get(event.commandId + '#' + event.payload.patientId) ?? 0),
        ),
      });
    }
  }
  return out;
}
