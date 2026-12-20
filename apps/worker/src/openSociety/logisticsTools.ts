import {
  idleAt,
  isPickupPoint,
  pickupTravelSeconds,
  residentLogisticsEvent,
  type ResidentLogisticsCommand,
  type WorldEvent,
} from '@aivilization/world';
import {
  LOGISTICS_TIERS,
  logisticsCapacity,
  parcelWaitsFor,
  quoteParcel,
  type LogisticsTier,
  type Parcel,
  type TownLogisticsState,
} from '@aivilization/society';
import { numberArg, stringArg, ToolRefusal } from './arguments';
import type { ToolExecution } from './informationTools';
import { digest } from './journal';
import { executeMaterialTool } from './materialTools';
import { applyOpenSocietyEffects } from './state';
import type { OpenSocietyManifest, OpenSocietyState } from './types';

/** One parcel as its parties see it: where it is now and who may take it there, until when. */
function parcelView(p: Parcel, at: number) {
  const where = parcelWaitsFor(p, at);
  return {
    id: p.id,
    from: p.senderId,
    to: p.recipientId,
    commodity: p.commodity,
    quantity: p.quantity,
    tier: p.tier,
    originId: p.originId,
    destinationId: p.destinationId,
    fee: p.fee,
    sentAt: p.sentAt,
    arrivesAt: p.arrivesAt,
    holdUntil: p.holdUntil,
    returnsAt: p.returnsAt,
    ...(p.orderId === undefined ? {} : { orderId: p.orderId }),
    ...(p.note === undefined ? {} : { note: p.note }),
    status: where?.phase ?? 'collected',
    ...(where && where.phase !== 'in-transit' && where.phase !== 'returning'
      ? { waitsAt: where.at, waitsFor: where.for }
      : {}),
    ...(p.collectedAt === undefined
      ? {}
      : { collectedAt: p.collectedAt, collectedBy: p.collectedBy }),
  };
}

function logistics(state: OpenSocietyState): TownLogisticsState {
  const s = state.world.residentLogistics;
  if (!s) throw new ToolRefusal('logistics-not-enabled');
  return s;
}
const tierArg = (args: Readonly<Record<string, unknown>>): LogisticsTier => {
  const t = stringArg(args, 'tier');
  if (!LOGISTICS_TIERS.includes(t as LogisticsTier))
    throw new ToolRefusal('logistics-unknown-tier');
  return t as LogisticsTier;
};

function quote(state: OpenSocietyState, actorId: string, args: Readonly<Record<string, unknown>>) {
  const s = logistics(state);
  const w = state.world;
  const to = stringArg(args, 'pickupPointId');
  const from = stringArg(args, 'fromId') || w.agents[actorId]?.locationId || '';
  if (!from) throw new ToolRefusal('origin-unknown:give-from-id');
  for (const id of [from, to])
    if (!isPickupPoint(w, id)) throw new ToolRefusal(`not-a-pickup-point:${id}`);
  const travelSeconds = pickupTravelSeconds(w, from, to);
  if (travelSeconds === undefined) throw new ToolRefusal('logistics-destination-unreachable');
  const quantity = numberArg(args, 'quantity');
  const at = w.clock.now;
  const tiers = args.tier === undefined ? LOGISTICS_TIERS : [tierArg(args)];
  return {
    fromId: from,
    pickupPointId: to,
    travelSeconds,
    quantity,
    termsRevision: s.current.revision,
    tiers: tiers.map((tier) => {
      const q = quoteParcel(s.current.terms, tier, travelSeconds, quantity);
      return {
        tier,
        fee: q.fee,
        transitSeconds: q.transitMs / 1000,
        arrivesAtIfSentNow: at + q.transitMs,
        waitsUntilIfSentNow: at + q.transitMs + s.current.terms.holdingMs,
        capacityToday: logisticsCapacity(s, at, tier),
      };
    }),
    note: 'A quote, not a booking: terms and capacity are those in force now. The sender pays the fee to the treasury; the recipient collects at the pickup point.',
  };
}

function list(state: OpenSocietyState, actorId: string, args: Readonly<Record<string, unknown>>) {
  const s = logistics(state);
  const role = stringArg(args, 'role');
  const open = args.open === true;
  const ids = (open ? s.open[actorId] : s.byResident[actorId]) ?? [];
  const offset = numberArg(args, 'offset');
  const limit = Math.min(numberArg(args, 'limit', 10), 30);
  const matching: Parcel[] = [];
  for (let i = ids.length - 1; i >= 0; i--) {
    const p = s.parcels[ids[i]!]!;
    if (role === 'sender' && p.senderId !== actorId) continue;
    if (role === 'recipient' && p.recipientId !== actorId) continue;
    matching.push(p);
  }
  return {
    items: matching.slice(offset, offset + limit).map((p) => parcelView(p, state.world.clock.now)),
    total: matching.length,
    nextOffset: offset + limit < matching.length ? offset + limit : null,
    note: 'Newest first. A parcel waits for its recipient at its pickup point until holdUntil, then goes back free and waits at its origin for its sender (returnsAt). Collect it there, while idle.',
    collectWith: 'town parcels collect --id ID',
  };
}

export function executeLogisticsTool(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
  requestId: string,
): ToolExecution {
  logistics(state);
  if (name === 'parcels.quote') return { data: quote(state, actorId, args), effects: {} };
  if (name === 'parcels.list') return { data: list(state, actorId, args), effects: {} };
  let command: ResidentLogisticsCommand;
  let before = state;
  let worldEvents: WorldEvent[] = [];
  if (name === 'parcels.collect') {
    command =
      args.gigDeliver === true
        ? { type: 'gig-deliver', parcelId: stringArg(args, 'id') }
        : { type: 'collect', parcelId: stringArg(args, 'id') };
  } else if (name === 'parcels.send') {
    const note = args.note === undefined ? {} : { note: stringArg(args, 'note') };
    const orderId = stringArg(args, 'orderId');
    if (orderId) {
      if (['recipientId', 'commodity', 'quantity', 'stockId'].some((k) => args[k] !== undefined))
        throw new ToolRefusal('order-parcel-takes-order-id-expected-revision-tier-and-note-only');
      const order = state.world.residentCommerce?.orders[orderId];
      const to = stringArg(args, 'pickupPointId');
      if (args.expectedRevision === undefined) throw new ToolRefusal('expected-revision-required');
      if (args.gigDelivery === true) {
        const destinationId = to || order?.pickupPointId || '';
        if (!destinationId) throw new ToolRefusal('pickup-point-id-required');
        command = {
          type: 'dispatch-gig',
          orderId,
          expectedRevision: numberArg(args, 'expectedRevision'),
          destinationId,
          ...(args.bountyCents === undefined
            ? {}
            : { bountyCents: numberArg(args, 'bountyCents') }),
          ...note,
        };
      } else {
        if (to && order?.pickupPointId !== undefined && to !== order.pickupPointId)
          throw new ToolRefusal(`order-goes-to-the-buyer-pickup-point:${order.pickupPointId}`);
        command = {
          type: 'ship-order',
          orderId,
          expectedRevision: numberArg(args, 'expectedRevision'),
          tier: tierArg(args),
          ...note,
        };
      }
    } else {
      for (const k of ['recipientId', 'pickupPointId', 'commodity', 'quantity'])
        if (args[k] === undefined) throw new ToolRefusal(`${k}-required`);
      if (args.expectedRevision !== undefined)
        throw new ToolRefusal('expected-revision-only-with-order-id');
      const commodity = stringArg(args, 'commodity');
      const quantity = numberArg(args, 'quantity');
      command = {
        type: 'send',
        recipientId: stringArg(args, 'recipientId'),
        destinationId: stringArg(args, 'pickupPointId'),
        commodity,
        quantity,
        tier: tierArg(args),
        ...note,
      };
      // From a stock here: the stock's own withdraw rule moves the goods to the sender's hands in
      // the same commit, so nothing is taken from a stock the sender may not withdraw from.
      const stockId = stringArg(args, 'stockId');
      if (stockId) {
        if (idleAt(state.world, actorId) === null)
          throw new ToolRefusal('logistics-sender-must-be-idle-at-a-pickup-point');
        const withdrawn = executeMaterialTool(
          state,
          manifest,
          actorId,
          'stocks.withdraw',
          { id: stockId, items: { [commodity]: quantity } },
          `${requestId}:parcel-stock`,
        );
        worldEvents = [...(withdrawn.effects.worldEvents ?? [])];
        before = applyOpenSocietyEffects(state, { worldEvents });
      }
    }
  } else throw new ToolRefusal('unknown-logistics-command');
  const d = residentLogisticsEvent({
    projection: before.world,
    actorId,
    command,
    requestId: `logistics-${digest([actorId, requestId]).slice(0, 32)}`,
    simulationId: manifest.simulationId,
    nextSequence: before.worldSequence + 1,
  });
  if (!d.accepted) throw new ToolRefusal(d.reason);
  worldEvents = [...worldEvents, ...d.events];
  const after = applyOpenSocietyEffects(before, { worldEvents: d.events }).world;
  const committed = d.events[0];
  const parcelId =
    committed?.type === 'ResidentLogisticsCommitted'
      ? committed.payload.events[0]?.type === 'ParcelSent'
        ? committed.payload.events[0].parcel.id
        : committed.payload.events[0]?.parcelId
      : undefined;
  const parcel = parcelId === undefined ? undefined : after.residentLogistics!.parcels[parcelId];
  const orderId = parcel?.orderId;
  return {
    data: {
      parcel: parcel && parcelView(parcel, after.clock.now),
      ...(orderId === undefined ? {} : { order: after.residentCommerce?.orders[orderId] }),
      readWith: 'town parcels list',
    },
    effects: { worldEvents },
  };
}

/** Items of each list a wake shows; the rest are a count and `town parcels list`. */
const PARCEL_CONTEXT_ITEMS = 5;
/**
 * Addressed to me, so pushed when I wake (town-logistics-v1): parcels that wait for me now (where,
 * from whom, until when) and my other parcels still under way. O(my uncollected parcels). Absent
 * while I have none.
 */
export function residentParcels(state: OpenSocietyState, actorId: string) {
  const s = state.world.residentLogistics;
  const ids = s?.open[actorId];
  if (!s || !ids?.length) return undefined;
  const at = state.world.clock.now;
  const waiting: Record<string, unknown>[] = [];
  const underWay: Record<string, unknown>[] = [];
  for (const id of ids) {
    const p = s.parcels[id]!;
    const where = parcelWaitsFor(p, at);
    if (!where) continue;
    const goods = { commodity: p.commodity, quantity: p.quantity };
    const order = p.orderId === undefined ? {} : { orderId: p.orderId };
    if (where.for === actorId && (where.phase === 'waiting' || where.phase === 'returned'))
      waiting.push({
        id,
        at: where.at,
        from: p.senderId,
        ...goods,
        until: where.until ?? null,
        ...(where.phase === 'returned' ? { cameBack: true } : {}),
        ...order,
      });
    else
      underWay.push({
        id,
        status: where.phase === 'waiting' ? 'waiting-for-recipient' : where.phase,
        from: p.senderId,
        to: p.recipientId,
        ...goods,
        place: where.at,
        ...(where.phase === 'in-transit'
          ? { arrivesAt: p.arrivesAt }
          : where.phase === 'returning'
            ? { backAt: p.returnsAt }
            : { until: p.holdUntil }),
        ...order,
      });
  }
  const byUntil = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    Number(a.until ?? Number.MAX_SAFE_INTEGER) - Number(b.until ?? Number.MAX_SAFE_INTEGER);
  return {
    waitingForYou: waiting.sort(byUntil).slice(0, PARCEL_CONTEXT_ITEMS),
    underWay: underWay.slice(0, PARCEL_CONTEXT_ITEMS),
    total: { waitingForYou: waiting.length, underWay: underWay.length },
    collectWith: 'town parcels collect --id ID (where it waits, idle)',
    readWith: 'town parcels list',
  };
}
