/**
 * The W1 application state: the ledgers the mechanism handlers own, folded from the committed W1
 * world events, plus the checkpoint cursors the simulated clock advances. It is present exactly
 * when the manifest explicitly enabled a W1 feature, so a pre-W1 town has no such field and its
 * snapshot bytes are unchanged.
 *
 * The ledgers are rebuilt by the same appliers the handlers use (`applySkillTierEvent`,
 * `applyLandLeaseEvent`).
 * Nothing here decides a rule; it only reads a committed fact back into the owner's ledger.
 */
import { addPortDepthUsage, initialPortDayState, rollPortDayState } from '@aivilization/economy';
import {
  applyLandLeaseEvent,
  createLandTenureLedger,
  type LandTenureLedger,
} from '@aivilization/premises';
import {
  applySkillTierEvent,
  createSkillTierLedger,
  type SkillTierLedger,
} from '@aivilization/society';
import { type TownDefinition, type WorldEvent } from '@aivilization/world';
import type { OpenSocietyManifest, OpenSocietyW1State } from './types';
import { skillTiersV1PolicyOf } from './skillTiersV1';

function initialLedgers(manifest: OpenSocietyManifest): {
  skills: SkillTierLedger;
  leases: LandTenureLedger;
} {
  const definition: TownDefinition | undefined = manifest.townDefinition;
  const skillPolicy = definition === undefined ? undefined : skillTiersV1PolicyOf(definition);
  const skills =
    skillPolicy === undefined
      ? undefined
      : createSkillTierLedger(skillPolicy, definition?.w1?.skills.foundingQualifications ?? []);
  const land = definition?.w1?.land;
  return {
    skills: skills ?? {
      policy: { version: 'skill-tiers-v1', industryTags: [], practiceHoursToTier: [0, 0] },
      qualifications: [],
      revocations: [],
      practiceHours: {},
    },
    leases:
      land === undefined
        ? createLandTenureLedger([])
        : createLandTenureLedger(land.parcels, land.leases),
  };
}

/** The empty W1 application state a town starts with; founding qualifications and leases are facts. */
export function initialW1State(manifest: OpenSocietyManifest): OpenSocietyW1State {
  const ledgers = initialLedgers(manifest);
  return {
    ...ledgers,
    portDay: initialPortDayState(0),
    lastSpoilageCheckpointAt: 0,
    lastRentCheckpointAt: 0,
    lastTransferAt: 0,
  };
}

/** Fold one committed W1 event into the application ledgers. Unknown facts are ignored. */
export function applyW1StateEvent(
  state: OpenSocietyW1State,
  event: WorldEvent,
): OpenSocietyW1State {
  let next = state;
  if (
    event.type === 'SkillTierPracticeRecorded' ||
    event.type === 'SkillTierQualificationGranted' ||
    event.type === 'SkillTierQualificationRevoked'
  ) {
    const skillEvent =
      event.type === 'SkillTierPracticeRecorded'
        ? { type: event.type, ...event.payload }
        : event.type === 'SkillTierQualificationGranted'
          ? {
              type: event.type,
              qualification: event.payload.qualification,
              evidence: event.payload.evidence,
            }
          : { type: event.type, revocation: event.payload.revocation };
    next = { ...next, skills: applySkillTierEvent(next.skills, skillEvent) };
  } else if (event.type === 'DefinitionTransferPosted') {
    // An operator's intervention is not a period of the definition's schedule.
    if (event.payload.kind !== 'intervention')
      next = { ...next, lastTransferAt: Math.max(next.lastTransferAt, event.payload.at) };
  } else if (event.type === 'LeaseSigned' || event.type === 'LeaseTransferred') {
    const payload = event.payload;
    const lease = {
      version: 'land-tenure-v1' as const,
      leaseId: payload.leaseId,
      parcelId: payload.parcelId,
      lessorId: payload.lessorId,
      lesseeId: payload.lesseeId,
      use: payload.use,
      from: payload.from,
      to: payload.to,
      rentPerPeriod: payload.rentPerPeriod ?? 0,
      due: {
        version: 'due-schedule-v1' as const,
        cadence: 'monthly' as const,
        firstDueAt: payload.from,
        graceMs: 0,
      },
      transferable: true,
      subleaseAllowed: true,
      ...(payload.parentLeaseId === undefined ? {} : { parentLeaseId: payload.parentLeaseId }),
    };
    const leaseEvent =
      event.type === 'LeaseSigned'
        ? {
            type: 'LeaseSigned' as const,
            lease,
            at: payload.at ?? payload.from,
            // A sublease names its parent: the parcel's root lease stays the parent's.
            ...(payload.parentLeaseId === undefined
              ? {}
              : { parentLeaseId: payload.parentLeaseId }),
          }
        : {
            type: 'LeaseTransferred' as const,
            lease,
            previousLesseeId: payload.lessorId,
            at: payload.at ?? payload.from,
          };
    try {
      next = { ...next, leases: applyLandLeaseEvent(next.leases, leaseEvent) };
    } catch {
      next = { ...next, leases: next.leases };
    }
  } else if (event.type === 'LeaseRentDue' || event.type === 'LeaseBreached') {
    // opening-tenure-v1: a collected or unpaid rent of the town's land, at its due instant.
    const payload = event.payload;
    const lease = next.leases.leases[payload.leaseId];
    const at = payload.at ?? next.lastRentCheckpointAt;
    if (lease !== undefined) {
      const amount = payload.rentPerPeriod ?? lease.rentPerPeriod;
      next = {
        ...next,
        leases: applyLandLeaseEvent(
          next.leases,
          event.type === 'LeaseRentDue'
            ? { type: 'LeaseRentDue', lease, amount, dueAt: at, at }
            : {
                type: 'LeaseBreached',
                lease,
                partyId: lease.lesseeId,
                reason: 'breached',
                amount,
                at,
              },
        ),
      };
    }
    next = { ...next, lastRentCheckpointAt: Math.max(next.lastRentCheckpointAt, at) };
  } else if (event.type === 'PortTradeSettledV3') {
    // The economy's own day roll: a trade on a later simulated day starts from empty depth, and a
    // replay folds the same days in the same order.
    const day = rollPortDayState(next.portDay, event.payload.at);
    next = {
      ...next,
      portDay: {
        day: day.day,
        usage: addPortDepthUsage(
          day.usage,
          event.payload.commodity,
          event.payload.direction,
          event.payload.quantity,
        ),
      },
    };
  } else if (event.type === 'OnlineOrderPlaced') {
    const day = rollPortDayState(next.portDay, event.payload.order.orderedAt);
    next = {
      ...next,
      portDay: {
        day: day.day,
        usage: addPortDepthUsage(
          day.usage,
          event.payload.order.commodity,
          'import',
          event.payload.order.quantity,
        ),
      },
    };
  } else if (event.type === 'PublicInfraUpgraded') {
    const portImports = event.payload.importPurchases.filter((p) => p.mode === 'port-v3');
    if (portImports.length > 0) {
      let day = rollPortDayState(next.portDay, event.payload.at);
      let usage = day.usage;
      for (const imp of portImports) {
        usage = addPortDepthUsage(usage, imp.commodity, 'import', imp.quantity);
        day = { ...day, usage };
      }
      next = { ...next, portDay: day };
    }
  } else if (event.type === 'OnlineSalesSettled') {
    if (event.payload.sales.length > 0) {
      let day = rollPortDayState(next.portDay, event.payload.at);
      let usage = day.usage;
      for (const sale of event.payload.sales) {
        usage = addPortDepthUsage(usage, sale.commodity, 'export', sale.quantity);
        day = { ...day, usage };
      }
      next = { ...next, portDay: day };
    }
  } else if (event.type === 'ResidentMaterialsCommitted') {
    const checkpoint = event.payload.events.reduce(
      (latest, fact) =>
        fact.type === 'ProcessCheckpointReached' ? Math.max(latest, fact.at) : latest,
      next.lastSpoilageCheckpointAt,
    );
    if (checkpoint !== next.lastSpoilageCheckpointAt)
      next = { ...next, lastSpoilageCheckpointAt: checkpoint };
  }
  return next;
}
