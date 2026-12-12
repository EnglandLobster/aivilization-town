/**
 * The W1 application state: the ledgers the mechanism handlers own, folded from the committed W1
 * world events, plus the checkpoint cursors the simulated clock advances. It is present exactly
 * when the manifest explicitly enabled a W1 feature, so a pre-W1 town has no such field and its
 * snapshot bytes are unchanged.
 *
 * The ledgers are rebuilt by the same appliers the handlers use (`applySkillTierEvent`,
 * `applyPledgeEvent`, `applyBilateralLoanEvent`, `applyStandingOrder*`, `applyLandLeaseEvent`).
 * Nothing here decides a rule; it only reads a committed fact back into the owner's ledger.
 */
import { createPledgeLedger, type PledgeLedger } from '@aivilization/credit';
import { addPortDepthUsage, initialPortDayState, rollPortDayState } from '@aivilization/economy';
import {
  applyBilateralLoanEvent,
  applyBilateralLoanPledgeBindings,
  applyPledgeEvent,
  createBilateralLoanLedger,
  type BilateralLoanLedger,
  type BilateralLoanTerms,
} from '@aivilization/credit';
import { createStandingOrderLedger, type StandingOrderLedger } from '@aivilization/commerce';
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
import { SECURED_CREDIT_VERSION } from '@aivilization/credit';
import {
  applyStandingOrderChanged,
  applyStandingOrderExecuted,
  type TownDefinition,
  type WorldEvent,
} from '@aivilization/world';
import type { OpenSocietyManifest, OpenSocietyW1State } from './types';
import { skillTiersV1PolicyOf } from './skillTiersV1';
import { openingLoanRecords } from './gen2/openingObligations';

function initialLedgers(manifest: OpenSocietyManifest): {
  skills: SkillTierLedger;
  pledges: PledgeLedger;
  loans: BilateralLoanLedger;
  standingOrders: StandingOrderLedger;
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
    pledges: createPledgeLedger(),
    // gen2 opening circumstances: the town opens with its named obligations on the loan book.
    loans: { ...createBilateralLoanLedger(), loans: openingLoanRecords(definition) },
    standingOrders: createStandingOrderLedger(),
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
    lastOrderCheckpointAt: 0,
    lastRentCheckpointAt: 0,
    lastTransferAt: 0,
  };
}

function pledgeEventOf(event: WorldEvent): Parameters<typeof applyPledgeEvent>[1] | undefined {
  if (event.type === 'PledgeRegistered') {
    const payload = event.payload;
    return {
      type: 'PledgeRegistered',
      pledge: {
        version: SECURED_CREDIT_VERSION,
        pledgeId: payload.pledgeId,
        assetId: payload.assetId,
        assetKind: payload.assetKind,
        debtorId: payload.debtorId,
        lenderId: payload.lenderId,
        value: payload.value ?? 1,
        registeredAt: payload.at,
        status: 'active',
      },
    };
  }
  if (event.type === 'PledgeReleased') {
    const payload = event.payload;
    return {
      type: 'PledgeReleased',
      pledge: {
        version: SECURED_CREDIT_VERSION,
        pledgeId: payload.pledgeId,
        assetId: payload.assetId,
        assetKind: payload.assetKind,
        debtorId: payload.debtorId,
        lenderId: payload.lenderId,
        value: payload.value ?? 1,
        registeredAt: payload.at,
        status: 'released',
      },
      at: payload.releasedAt ?? payload.at,
      reason: payload.reason ?? 'manual',
      ...(payload.contractId === undefined ? {} : { contractId: payload.contractId }),
    };
  }
  if (event.type === 'PledgeDefaultTransferred') {
    const transfer = event.payload;
    return {
      type: 'PledgeDefaultTransferred',
      transfer: {
        version: SECURED_CREDIT_VERSION,
        contractId: transfer.contractId,
        pledgeId: transfer.pledgeId,
        assetId: transfer.assetId,
        fromId: transfer.fromId,
        toId: transfer.toId,
        at: transfer.at,
      },
      assetKind: transfer.assetKind,
    };
  }
  return undefined;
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
  } else if (
    event.type === 'PledgeRegistered' ||
    event.type === 'PledgeReleased' ||
    event.type === 'PledgeDefaultTransferred'
  ) {
    const pledgeEvent = pledgeEventOf(event);
    if (pledgeEvent !== undefined)
      next = { ...next, pledges: applyPledgeEvent(next.pledges, pledgeEvent) };
  } else if (event.type === 'BilateralLoanIssued') {
    const { contract, due, consent, issuedAt } = event.payload;
    const terms: BilateralLoanTerms = {
      version: SECURED_CREDIT_VERSION,
      contract,
      due: structuredClone(due),
      consent: structuredClone(consent),
    };
    const loan = {
      terms,
      status: 'active' as const,
      principalOutstanding: contract.principal,
      accruedInterest: 0,
      interestPaid: 0,
      principalPaid: 0,
      missedMovements: 0,
      lastSettledAt: issuedAt,
      issuedAt,
    };
    const loanEvent = { type: 'BilateralLoanIssued' as const, loan };
    let loans: BilateralLoanLedger;
    try {
      loans = applyBilateralLoanEvent(next.loans, loanEvent);
    } catch {
      // A historical fact whose clause shapes are outside this reader is left untranslated; the
      // other W1 ledgers keep folding.
      loans = next.loans;
    }
    next = {
      ...next,
      loans,
      pledges: applyBilateralLoanPledgeBindings(next.pledges, loanEvent),
    };
  } else if (event.type === 'BilateralLoanPaid') {
    const payload = event.payload;
    const loanEvent = {
      type: 'BilateralLoanPaid' as const,
      contractId: payload.contractId,
      at: payload.at,
      amount: payload.amount,
      interestPaid: payload.interestPaid,
      principalPaid: payload.principalPaid,
      status: payload.status,
      releasedPledgeIds: payload.releasedPledgeIds,
    };
    next = {
      ...next,
      loans: applyBilateralLoanEvent(next.loans, loanEvent),
      pledges: applyBilateralLoanPledgeBindings(next.pledges, loanEvent),
    };
  } else if (event.type === 'BilateralLoanBreached') {
    const payload = event.payload;
    next = {
      ...next,
      loans: applyBilateralLoanEvent(next.loans, {
        type: 'BilateralLoanBreached',
        contractId: payload.contractId,
        breach: payload.breach,
        missedMovements: payload.missedMovements,
        accruedInterest: payload.accruedInterest,
      }),
    };
  } else if (event.type === 'BilateralLoanDefaulted') {
    const payload = event.payload;
    const loanEvent = {
      type: 'BilateralLoanDefaulted' as const,
      contractId: payload.contractId,
      at: payload.at,
      missedMovements: payload.missedMovements,
      transfers: payload.transfers,
    };
    next = {
      ...next,
      loans: applyBilateralLoanEvent(next.loans, loanEvent),
      pledges: applyBilateralLoanPledgeBindings(next.pledges, loanEvent),
    };
  } else if (event.type === 'StandingOrderChanged') {
    next = { ...next, standingOrders: applyStandingOrderChanged(next.standingOrders, event) };
  } else if (event.type === 'StandingOrderExecuted' || event.type === 'StandingOrderStopped') {
    if (event.type === 'StandingOrderExecuted')
      next = { ...next, standingOrders: applyStandingOrderExecuted(next.standingOrders, event) };
    next = {
      ...next,
      lastOrderCheckpointAt: Math.max(next.lastOrderCheckpointAt, event.payload.at),
    };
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
