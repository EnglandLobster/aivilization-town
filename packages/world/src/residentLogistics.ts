import {
  applyCommerceEvent,
  decideOrderShipment,
  shippedOrderCollected,
  type CommerceEvent,
} from '@aivilization/commerce';
import {
  addInventory,
  assertMoneySupplyDelta,
  createMoneyTransfer,
  economicAccount,
  removeInventory,
  type AccountingTransaction,
} from '@aivilization/economy';
import { publicEqual, type PublicProposal } from '@aivilization/governance';
import { applyEnterpriseCommerceCash, enterpriseMayOperate } from '@aivilization/enterprise';
import {
  createEventEnvelope,
  type LocationId,
  refusal,
  reasonOfError,
  type RefusalReason,
} from '@aivilization/sim-core';
import {
  applyLogisticsEvent,
  applyLogisticsTermsChange,
  computeGigBountyCents,
  decideParcelCollection,
  decideParcelGigDelivery,
  decideParcelSend,
  enactLogisticsTerms,
  LOGISTICS_BOUNTY_ESCROW_SERVICE,
  TOWN_LOGISTICS_POLICY,
  type LogisticsEvent,
  type LogisticsTermsChanged,
  type LogisticsTier,
  type ParcelSendInput,
} from '@aivilization/society';
import { type WorldEvent } from './events';
import { isAgentOnOutwork } from './outwork';
import type { WorldProjection } from './projection';
import { secondsOnFoot, withLoad } from './traffic';

/**
 * town-logistics-v1 in the world: a resident's parcel commands, decided on the world's facts (who
 * is where and idle, inventories, balances, the order an order-parcel fulfils), recorded as one
 * event that moves the fee to the treasury and the goods into or out of custody, atomically. The
 * reducer re-decides the command on the state before it as proof, so replay cannot diverge.
 */
export type ResidentLogisticsCommand =
  | {
      /** Goods the sender carries, to a named recipient at a pickup point (a gift needs no order). */
      readonly type: 'send';
      readonly recipientId: string;
      readonly destinationId: string;
      readonly commodity: string;
      readonly quantity: number;
      readonly tier: LogisticsTier;
      readonly note?: string;
    }
  | {
      /** The seller ships the goods a paid shipped order holds to the pickup point the buyer named. */
      readonly type: 'ship-order';
      readonly orderId: string;
      readonly expectedRevision: number;
      readonly tier: LogisticsTier;
      readonly note?: string;
    }
  | {
      /** Seller dispatches any paid goods order into the local gig parcel delivery queue. */
      readonly type: 'dispatch-gig';
      readonly orderId: string;
      readonly expectedRevision: number;
      readonly destinationId: string;
      readonly bountyCents?: number;
      readonly note?: string;
    }
  | {
      /** Any idle adult resident picks up and delivers an open parcel to its recipient. */
      readonly type: 'gig-deliver';
      readonly parcelId: string;
    }
  | { readonly type: 'collect'; readonly parcelId: string };
export type ResidentLogisticsCourierEffect = {
  readonly courierId: string;
  readonly destinationId: string;
  readonly durationSeconds: number;
  readonly energyCost: number;
};
export type ResidentLogisticsPayload = {
  readonly policyVersion: typeof TOWN_LOGISTICS_POLICY.version;
  readonly actorId: string;
  readonly command: ResidentLogisticsCommand;
  readonly events: readonly LogisticsEvent[];
  /** The order a shipment or collection moves on (town-logistics-v1 shipped delivery). */
  readonly commerce: readonly CommerceEvent[];
  /** Balanced domestic money transfers (fee, bounty escrow, bounty payout, bounty refund). */
  readonly transactions: readonly AccountingTransaction[];
  /** Real travel time, destination, and energy cost for a crowdsourced gig courier delivery. */
  readonly courierEffect?: ResidentLogisticsCourierEffect;
};
type Decided = Pick<
  ResidentLogisticsPayload,
  'events' | 'commerce' | 'transactions' | 'courierEffect'
>;
type Refusal = { readonly accepted: false; readonly reason: RefusalReason };
const no = (reason: RefusalReason): Refusal => ({ accepted: false, reason });

/** Every place in the town is a public place, and so a pickup point. */
export function isPickupPoint(w: WorldProjection, placeId: string): boolean {
  return Object.hasOwn(w.locations, placeId);
}
/** Seconds on foot this hour between two pickup points; undefined when unreachable. */
export function pickupTravelSeconds(
  w: WorldProjection,
  fromId: string,
  toId: string,
): number | undefined {
  return secondsOnFoot(w, fromId)(toId);
}
/** Where the resident is, when they are there, idle and not travelling; null otherwise. */
export function idleAt(w: WorldProjection, id: string): string | null {
  const agent = w.agents[id];
  if (
    !agent ||
    agent.locationId === null ||
    w.transitByAgent?.[id] !== undefined ||
    (w.activityTimeByAgent[id]?.availableAt ?? 0) > w.clock.now
  )
    return null;
  return agent.locationId;
}
/** A parcel of a shipped order can no longer reach the buyer once its holding period ended. */
export function shipmentReturned(w: WorldProjection, parcelId: string | undefined): boolean {
  const p = parcelId === undefined ? undefined : w.residentLogistics?.parcels[parcelId];
  if (!p) return false;
  if (p.status === 'sent' && w.clock.now >= p.holdUntil) return true;
  if (p.status === 'collected' && p.collectedAt !== undefined && p.collectedAt >= p.returnsAt) {
    // Old snapshots have no returnedToSender key: a personal return is derived from who took it
    // back after the return trip; an enterprise return is the current manager's signature.
    return p.senderAccount === undefined
      ? p.collectedBy === p.senderId
      : p.returnedToSender === true || p.collectedBy !== undefined;
  }
  return p.returnedToSender === true;
}

function sendParcel(
  w: WorldProjection,
  input: Omit<ParcelSendInput, 'travelSeconds' | 'at' | 'originId'>,
  transactionId: string,
):
  | {
      readonly accepted: true;
      readonly events: LogisticsEvent[];
      readonly fee: AccountingTransaction[];
    }
  | Refusal {
  const s = w.residentLogistics!;
  const origin = idleAt(w, input.senderId);
  if (origin === null) return no(refusal('logistics-sender-must-be-idle-at-a-pickup-point'));
  if (!w.agents[input.recipientId]) return no(refusal('logistics-unknown-recipient'));
  if (!isPickupPoint(w, input.destinationId))
    return no(refusal('not-a-pickup-point', { placeId: input.destinationId }));
  const travelSeconds = pickupTravelSeconds(w, origin, input.destinationId);
  if (travelSeconds === undefined) return no(refusal('logistics-destination-unreachable'));
  const d = decideParcelSend(s, { ...input, originId: origin, travelSeconds, at: w.clock.now });
  if (!d.accepted) return d;
  const bountyCents = d.event.parcel.bountyHeld ?? 0;
  const fee = d.event.parcel.fee;
  const payer = input.senderAccount
    ? w.enterprises[input.senderAccount.id]
    : w.agents[input.senderId];
  if (!payer) return no('logistics-unknown-sender-account');
  if (input.bountyCents !== undefined) {
    if (bountyCents > 0 && payer.balance < bountyCents) return no(refusal('insufficient-balance'));
    return {
      accepted: true,
      events: [d.event],
      fee:
        bountyCents > 0
          ? [
              createMoneyTransfer({
                transactionId: `${transactionId}:parcel-bounty`,
                reason: 'parcel-bounty-escrow',
                from: input.senderAccount
                  ? economicAccount('enterprise', input.senderAccount.id)
                  : economicAccount('agent', input.senderId),
                to: economicAccount('public-service', LOGISTICS_BOUNTY_ESCROW_SERVICE),
                amount: bountyCents,
              }),
            ]
          : [],
    };
  }
  if (fee > 0 && w.treasury === undefined) return no('logistics-needs-a-treasury');
  if (payer.balance < fee) return no(refusal('insufficient-balance'));
  return {
    accepted: true,
    events: [d.event],
    fee:
      fee > 0
        ? [
            createMoneyTransfer({
              transactionId: `${transactionId}:parcel-fee`,
              reason: 'parcel-fee',
              from: input.senderAccount
                ? economicAccount('enterprise', input.senderAccount.id)
                : economicAccount('agent', input.senderId),
              to: economicAccount('treasury', 'public-treasury'),
              amount: fee,
            }),
          ]
        : [],
  };
}

export function decideResidentLogistics(
  w: WorldProjection,
  actorId: string,
  c: ResidentLogisticsCommand,
  transactionId: string,
  /** Replay of a pre-senderAccount personal shipment: no enterprise account or authority. */
  legacyPersonalShipment = false,
): ({ readonly accepted: true } & Decided) | Refusal {
  const s = w.residentLogistics;
  if (!s) return no('logistics-not-enabled');
  if (!w.agents[actorId]) return no('known-resident-required');
  if (c.type === 'collect') {
    const here = idleAt(w, actorId);
    const collecting = s.parcels[c.parcelId];
    const senderMayCollect =
      collecting?.senderAccount === undefined
        ? false
        : (() => {
            const e = w.enterprises[collecting.senderAccount.id];
            return e !== undefined && enterpriseMayOperate(e, actorId, 'trade');
          })();
    const d = decideParcelCollection(s, {
      parcelId: c.parcelId,
      actorId,
      at: w.clock.now,
      locationId: here,
      ...(senderMayCollect ? { senderMayCollect: true } : {}),
    });
    if (!d.accepted) return no(d.reason);
    const p = s.parcels[c.parcelId]!;
    const order =
      p.orderId === undefined || d.event.role !== 'recipient'
        ? undefined
        : w.residentCommerce?.orders[p.orderId];
    const delivered =
      order && shippedOrderCollected(order, { parcelId: p.id, by: actorId, at: w.clock.now });
    const refundAmount = p.bountyHeld !== undefined && p.bountyHeld > 0 ? p.bountyHeld : 0;
    const refundTx: AccountingTransaction[] =
      refundAmount > 0
        ? [
            createMoneyTransfer({
              transactionId: `${transactionId}:parcel-bounty-refund`,
              reason: 'parcel-bounty-refund',
              from: economicAccount('public-service', LOGISTICS_BOUNTY_ESCROW_SERVICE),
              to: p.senderAccount
                ? economicAccount('enterprise', p.senderAccount.id)
                : economicAccount('agent', p.senderId),
              amount: refundAmount,
            }),
          ]
        : [];
    return {
      accepted: true,
      events: [d.event],
      commerce: delivered ? [{ type: 'OrderChanged', order: delivered }] : [],
      transactions: refundTx,
    };
  }
  if (c.type === 'gig-deliver') {
    const here = idleAt(w, actorId);
    if (here === null) return no(refusal('logistics-courier-must-be-idle-in-town'));
    if (isAgentOnOutwork(w, actorId)) return no(refusal('logistics-courier-on-outwork'));
    const d = decideParcelGigDelivery(s, {
      parcelId: c.parcelId,
      courierId: actorId,
      at: w.clock.now,
    });
    if (!d.accepted) return d;
    const p = d.parcel;
    const leg1 = pickupTravelSeconds(w, here, p.originId);
    const leg2 = pickupTravelSeconds(w, p.originId, p.destinationId);
    if (leg1 === undefined || leg2 === undefined)
      return no(refusal('logistics-destination-unreachable'));
    const totalSeconds = leg1 + leg2;
    const durationSeconds = Math.max(60, Math.round(totalSeconds));
    const energyCost = Math.min(12, Math.max(1, Math.round(totalSeconds / 180)));
    const order = p.orderId === undefined ? undefined : w.residentCommerce?.orders[p.orderId];
    const delivered =
      order &&
      shippedOrderCollected(order, {
        parcelId: p.id,
        by: actorId,
        at: w.clock.now,
        deliveredByCourier: true,
      });
    const payoutTx: AccountingTransaction[] =
      d.bountyPaid > 0
        ? [
            createMoneyTransfer({
              transactionId: `${transactionId}:parcel-gig-wage`,
              reason: 'parcel-gig-wage',
              from: economicAccount('public-service', LOGISTICS_BOUNTY_ESCROW_SERVICE),
              to: economicAccount('agent', actorId),
              amount: d.bountyPaid,
            }),
          ]
        : [];
    return {
      accepted: true,
      events: [d.event],
      commerce: delivered ? [{ type: 'OrderChanged', order: delivered }] : [],
      transactions: payoutTx,
      courierEffect: {
        courierId: actorId,
        destinationId: p.destinationId,
        durationSeconds,
        energyCost,
      },
    };
  }
  if (c.type === 'dispatch-gig') {
    const commerce = w.residentCommerce;
    if (!commerce) return no('commerce-not-enabled');
    const origin = idleAt(w, actorId);
    if (origin === null) return no(refusal('logistics-sender-must-be-idle-at-a-pickup-point'));
    if (!isPickupPoint(w, c.destinationId))
      return no(refusal('not-a-pickup-point', { placeId: c.destinationId }));
    const travelSeconds = pickupTravelSeconds(w, origin, c.destinationId);
    if (travelSeconds === undefined) return no(refusal('logistics-destination-unreachable'));
    const parcelId = `parcel-${s.parcelCount + 1}`;
    const shipped = decideOrderShipment(commerce, actorId, w.clock.now, {
      id: c.orderId,
      expectedRevision: c.expectedRevision,
      parcelId,
      allowGigDispatch: true,
      pickupPointId: c.destinationId,
      enterpriseMayAct: (residentId: string, enterpriseId: string) => {
        const e = w.enterprises[enterpriseId];
        return e !== undefined && enterpriseMayOperate(e, residentId, 'trade');
      },
    });
    if (!shipped.accepted) return shipped;
    const payer = shipped.order.sellerAccount
      ? w.enterprises[shipped.order.sellerAccount.id]
      : w.agents[actorId];
    if (!payer) return no('logistics-unknown-sender-account');
    const suggestedBounty = computeGigBountyCents(travelSeconds);
    const bountyCents =
      c.bountyCents !== undefined
        ? c.bountyCents
        : payer.balance >= suggestedBounty
          ? suggestedBounty
          : 0;
    const d = sendParcel(
      w,
      {
        senderId: actorId,
        ...(shipped.order.sellerAccount
          ? { senderAccount: { ...shipped.order.sellerAccount } }
          : {}),
        recipientId: shipped.order.buyerId,
        tier: 'standard',
        commodity: shipped.commodity,
        quantity: shipped.quantity,
        destinationId: shipped.destinationId,
        orderId: c.orderId,
        bountyCents,
        ...(c.note === undefined ? {} : { note: c.note }),
      },
      transactionId,
    );
    if (!d.accepted) return d;
    return {
      accepted: true,
      events: d.events,
      commerce: [{ type: 'OrderChanged', order: shipped.order }],
      transactions: d.fee,
    };
  }
  if (c.type === 'send') {
    if ((w.agents[actorId].inventory[c.commodity] ?? 0) < c.quantity - 1e-9)
      return no('insufficient-inventory');
    const d = sendParcel(
      w,
      {
        senderId: actorId,
        recipientId: c.recipientId,
        tier: c.tier,
        commodity: c.commodity,
        quantity: c.quantity,
        destinationId: c.destinationId,
        ...(c.note === undefined ? {} : { note: c.note }),
      },
      transactionId,
    );
    return d.accepted ? { accepted: true, events: d.events, commerce: [], transactions: d.fee } : d;
  }
  const commerce = w.residentCommerce;
  if (!commerce) return no('commerce-not-enabled');
  const parcelId = `parcel-${s.parcelCount + 1}`;
  const shipped = decideOrderShipment(commerce, actorId, w.clock.now, {
    id: c.orderId,
    expectedRevision: c.expectedRevision,
    parcelId,
    ...(legacyPersonalShipment
      ? { legacySellerIdOnly: true }
      : {
          enterpriseMayAct: (residentId: string, enterpriseId: string) => {
            const e = w.enterprises[enterpriseId];
            return e !== undefined && enterpriseMayOperate(e, residentId, 'trade');
          },
        }),
  });
  if (!shipped.accepted) return shipped;
  const d = sendParcel(
    w,
    {
      senderId: actorId,
      ...(!legacyPersonalShipment && shipped.order.sellerAccount
        ? { senderAccount: { ...shipped.order.sellerAccount } }
        : {}),
      recipientId: shipped.order.buyerId,
      tier: c.tier,
      commodity: shipped.commodity,
      quantity: shipped.quantity,
      destinationId: shipped.destinationId,
      orderId: c.orderId,
      ...(c.note === undefined ? {} : { note: c.note }),
    },
    transactionId,
  );
  if (!d.accepted) return d;
  return {
    accepted: true,
    events: d.events,
    commerce: [{ type: 'OrderChanged', order: shipped.order }],
    transactions: d.fee,
  };
}

export function residentLogisticsEvent(input: {
  readonly projection: WorldProjection;
  readonly actorId: string;
  readonly command: ResidentLogisticsCommand;
  readonly requestId: string;
  readonly simulationId: string;
  readonly nextSequence: number;
}): { readonly accepted: true; readonly events: readonly WorldEvent[] } | Refusal {
  const id = `${input.requestId}:logistics`;
  const d = decideResidentLogistics(input.projection, input.actorId, input.command, id);
  if (!d.accepted) return d;
  return {
    accepted: true,
    events: [
      createEventEnvelope({
        id,
        simulationId: input.simulationId,
        type: 'ResidentLogisticsCommitted' as const,
        sequence: input.nextSequence,
        occurredAt: input.projection.clock.now,
        payload: {
          policyVersion: TOWN_LOGISTICS_POLICY.version,
          actorId: input.actorId,
          command: structuredClone(input.command),
          events: d.events,
          commerce: d.commerce,
          transactions: d.transactions,
          ...(d.courierEffect === undefined ? {} : { courierEffect: d.courierEffect }),
        } satisfies ResidentLogisticsPayload,
      }),
    ],
  };
}

/** Re-decides the command on the state before it as proof; then moves exactly what it recorded. */
export function applyResidentLogisticsProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'ResidentLogisticsCommitted') return undefined;
  const p = e.payload;
  if (
    !w.residentLogistics ||
    p.policyVersion !== TOWN_LOGISTICS_POLICY.version ||
    e.occurredAt !== w.clock.now
  )
    throw Error('invalid-logistics-commit');
  const sent = p.events.find((event) => event.type === 'ParcelSent');
  const legacyPersonalShipment =
    (p.command.type === 'send' || p.command.type === 'ship-order') &&
    sent?.type === 'ParcelSent' &&
    sent.parcel.senderAccount === undefined;
  const expected = decideResidentLogistics(w, p.actorId, p.command, e.id, legacyPersonalShipment);
  if (
    !expected.accepted ||
    !publicEqual(expected.events, p.events) ||
    !publicEqual(expected.commerce, p.commerce) ||
    !publicEqual(expected.transactions, p.transactions) ||
    !publicEqual(expected.courierEffect ?? null, p.courierEffect ?? null)
  )
    throw Error('logistics-proof-mismatch');
  for (const tx of p.transactions) assertMoneySupplyDelta({ transaction: tx, moneySupplyDelta: 0 });
  let logistics = w.residentLogistics;
  for (const ev of p.events) logistics = applyLogisticsEvent(logistics, ev);
  let commerce = w.residentCommerce;
  for (const ev of p.commerce) commerce = applyCommerceEvent(commerce, ev);
  const agents = { ...w.agents };
  const enterprises = { ...w.enterprises };
  let activityTimeByAgent = w.activityTimeByAgent;
  let enterprisesChanged = false;
  let treasury = w.treasury;
  for (const ev of p.events) {
    if (ev.type === 'ParcelSent') {
      const parcel = ev.parcel;
      const charged = parcel.fee + (parcel.bountyHeld ?? 0);
      if (parcel.senderAccount) {
        const enterprise = enterprises[parcel.senderAccount.id];
        if (!enterprise) throw Error('logistics-enterprise-sender-unknown');
        enterprises[parcel.senderAccount.id] = applyEnterpriseCommerceCash(
          enterprise,
          -charged,
          'running',
        );
        enterprisesChanged = true;
      } else {
        const sender = agents[parcel.senderId]!;
        agents[parcel.senderId] = {
          ...sender,
          balance: sender.balance - charged,
          // An order's goods leave the order's custody (its OrderChanged), not the sender's hands.
          ...(parcel.orderId === undefined
            ? { inventory: removeInventory(sender.inventory, parcel.commodity, parcel.quantity) }
            : {}),
        };
      }
      if (parcel.fee > 0) treasury = (treasury ?? 0) + parcel.fee;
    } else {
      const parcel = w.residentLogistics.parcels[ev.parcelId]!;
      const bounty = parcel.bountyHeld ?? 0;
      if (ev.role === 'courier') {
        const recipient = agents[parcel.recipientId]!;
        agents[parcel.recipientId] = {
          ...recipient,
          inventory: addInventory(recipient.inventory, parcel.commodity, parcel.quantity),
        };
        const courier = agents[ev.by]!;
        const effect = p.courierEffect;
        const energyNext =
          effect === undefined
            ? courier.physiology.energy
            : Math.max(0, courier.physiology.energy - effect.energyCost);
        agents[ev.by] = {
          ...courier,
          balance: courier.balance + bounty,
          ...(effect === undefined
            ? {}
            : {
                locationId: effect.destinationId as LocationId,
                physiology: { ...courier.physiology, energy: energyNext },
              }),
        };
        if (effect !== undefined) {
          activityTimeByAgent = {
            ...activityTimeByAgent,
            [ev.by]: {
              agentId: ev.by as never,
              activity: 'travel',
              commandType: 'AgentOnlineTrade',
              policyVersion: 'exclusive-agent-activity-time-v2',
              settlementTiming: 'effects-at-commit',
              startedAt: e.occurredAt,
              durationSeconds: effect.durationSeconds,
              availableAt: e.occurredAt + effect.durationSeconds * 1000,
              committedAt: e.occurredAt,
            },
          };
        }
      } else if (parcel.senderAccount && ev.role === 'sender') {
        const enterprise = enterprises[parcel.senderAccount.id];
        if (!enterprise) throw Error('logistics-enterprise-sender-unknown');
        enterprises[parcel.senderAccount.id] = {
          ...applyEnterpriseCommerceCash(enterprise, bounty, 'running'),
          inventory: addInventory(enterprise.inventory, parcel.commodity, parcel.quantity),
        };
        enterprisesChanged = true;
      } else {
        if (bounty > 0) {
          if (parcel.senderAccount) {
            const enterprise = enterprises[parcel.senderAccount.id];
            if (!enterprise) throw Error('logistics-enterprise-sender-unknown');
            enterprises[parcel.senderAccount.id] = applyEnterpriseCommerceCash(
              enterprise,
              bounty,
              'running',
            );
            enterprisesChanged = true;
          } else {
            const sender = agents[parcel.senderId]!;
            agents[parcel.senderId] = { ...sender, balance: sender.balance + bounty };
          }
        }
        const collector = agents[ev.by]!;
        agents[ev.by] = {
          ...collector,
          inventory: addInventory(collector.inventory, parcel.commodity, parcel.quantity),
        };
      }
    }
  }
  const { courierEffect } = p;
  const carried = p.events.flatMap((ev) =>
    'parcelId' in ev ? (w.residentLogistics!.parcels[ev.parcelId] ?? []) : [],
  )[0];
  const next: WorldProjection = {
    ...w,
    agents,
    activityTimeByAgent,
    ...(enterprisesChanged ? { enterprises } : {}),
    ...(treasury === undefined ? {} : { treasury }),
    residentLogistics: logistics,
    ...(commerce ? { residentCommerce: commerce } : {}),
  };
  return courierEffect === undefined || carried === undefined
    ? next
    : withLoad(next, {
        from: carried.originId,
        to: carried.destinationId,
        goods: carried.commodity,
        of: courierEffect.courierId,
        courier: true,
      });
}

/** `set-logistics`, decided on current facts; shared by decisions and office acts. */
export function decideLogisticsAction(
  w: WorldProjection,
  p: PublicProposal,
  actorId: string,
): { accepted: true; change: LogisticsTermsChanged } | Refusal {
  const a = p.action;
  if (a.kind !== 'set-logistics' || !w.residentLogistics) return no('logistics-not-enabled');
  try {
    return {
      accepted: true,
      change: enactLogisticsTerms({
        state: w.residentLogistics,
        at: w.clock.now,
        expectedRevision: a.expectedRevision,
        terms: a.terms,
        source: {
          kind: 'public-decision',
          proposalId: p.id,
          actorId,
          procedureRevision: p.procedureRevision,
        },
      }),
    };
  } catch (error) {
    return no(reasonOfError(error));
  }
}
export function applyLogisticsAction(
  w: WorldProjection,
  p: PublicProposal,
  actorId: string,
  recorded: LogisticsTermsChanged,
): WorldProjection {
  const expected = decideLogisticsAction(w, p, actorId);
  if (!expected.accepted || !publicEqual(expected.change, recorded))
    throw Error('logistics-effect-mismatch');
  return { ...w, residentLogistics: applyLogisticsTermsChange(w.residentLogistics!, recorded) };
}
