/**
 * Goods in somebody's hands that stay somebody else's, as the town's people deal in them: into the
 * hands of a neighbour, a shop or a firm of one's own and back again, and home to whoever they
 * belong to when one of the two is no more. The account itself is the world's (`entrusted.ts`).
 */
import type { FirmOrder, FirmOrders, WorldEvent, WorldProjection } from '@aivilization/world';
import {
  agreementSettlementEvent,
  entrustedLots,
  heirsOfTitles,
  isAlive,
  parseEnterprisePartyId,
  TOWN_PARTY,
} from '@aivilization/world';
import type { AgreementsState } from '@aivilization/agreements';
import { ToolRefusal } from '../arguments';
import { successionOf } from '../gone';
import { partyIdsFor } from './agreementPolicy';
import { namesOf } from './obligationWords';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';

/** What each firm has signed to deliver and has not yet: the next time of each of its deals. */
export function firmOrdersOf(agreements: AgreementsState | undefined): FirmOrders | undefined {
  const orders: Record<string, FirmOrder[]> = {};
  for (const id of agreements?.openObligations ?? []) {
    const { content, debtorId, creditorId, dueAt } = agreements!.obligations[id]!;
    const firmId = parseEnterprisePartyId(debtorId);
    if (content.kind !== 'goods' || content.stays === true || firmId === undefined) continue;
    const { commodity, quantity } = content;
    (orders[firmId] ??= []).push({ commodity, quantity, buyerId: creditorId, dueAt });
  }
  for (const list of Object.values(orders)) list.sort((a, b) => a.dueAt - b.dueAt);
  return Object.keys(orders).length === 0 ? undefined : orders;
}

/** Goods that change hands and not owner: given to be kept or worked on, or given back. */
export function entrustedMove(
  { state, manifest }: { state: OpenSocietyState; manifest: OpenSocietyManifest },
  requestId: string,
  goods: {
    readonly from: string;
    readonly to: string;
    /** Whose they stay; absent: they go from one firm of the same owner to another. */
    readonly staysWith?: string;
    readonly commodity: string;
    readonly quantity: number;
  },
): OpenSocietyEffects {
  const decided = agreementSettlementEvent({
    projection: state.world,
    ref: `${goods.from}>${goods.to}`,
    reason: 'entrusted',
    transfers: [],
    goods: [goods],
    requestId,
    simulationId: manifest.simulationId,
    nextSequence: state.worldSequence + 1,
  });
  if (!decided.accepted) throw new ToolRefusal(decided.reason);
  return { worldEvents: [decided.event] };
}

const isThere = (world: WorldProjection, partyId: string): boolean => {
  const firmId = parseEnterprisePartyId(partyId);
  return firmId === undefined
    ? partyId === TOWN_PARTY || isAlive(world, partyId)
    : world.enterprises[firmId] !== undefined && world.enterprises[firmId].status !== 'closed';
};

/** `effects` with the goods of others brought home from whoever, by them, is no more. */
export function withGoodsBroughtHome(
  before: OpenSocietyState,
  manifest: OpenSocietyManifest,
  requestId: string,
  effects: OpenSocietyEffects,
): OpenSocietyEffects {
  if (effects.worldEvents === undefined || entrustedLots(before.world).length === 0) return effects;
  let running = applyOpenSocietyEffects(before, effects);
  const brought: WorldEvent[] = [];
  /** Whose they are now: a closed firm's are its owner's, those of the dead their heir's. */
  const ownerNow = (partyId: string): string => {
    if (isThere(running.world, partyId)) return partyId;
    const firmId = parseEnterprisePartyId(partyId);
    if (firmId !== undefined)
      return ownerNow(String(before.world.enterprises[firmId]?.ownerAgentId ?? TOWN_PARTY));
    const [heir] = heirsOfTitles({
      projection: before.world,
      ...successionOf(before, partyId, [partyId]),
    }).toIds;
    return heir !== undefined && isThere(running.world, heir) ? heir : TOWN_PARTY;
  };
  for (const { holderId, ownerId, commodity, goods } of entrustedLots(running.world)) {
    if (goods.held <= 0) continue;
    if (isThere(running.world, holderId) && isThere(running.world, ownerId)) continue;
    const step = entrustedMove(
      { state: running, manifest },
      `${requestId}:home:${brought.length}`,
      {
        from: holderId,
        to: ownerNow(ownerId),
        staysWith: ownerId,
        commodity,
        quantity: goods.held,
      },
    );
    brought.push(...step.worldEvents!);
    running = applyOpenSocietyEffects(running, step);
  }
  return brought.length === 0
    ? effects
    : { ...effects, worldEvents: [...effects.worldEvents, ...brought] };
}

/** How the owner agrees with a firm on what is made of their goods: a supply at the price of the work. */
export function toHaveItMade(
  { enterprises }: WorldProjection,
  { ownerId, holderId }: { readonly ownerId: string; readonly holderId: string },
): string | undefined {
  const [maker, firm] = [holderId, ownerId].map(parseEnterprisePartyId);
  const runs = (firmId: string) => String(enterprises[firmId]?.ownerAgentId);
  if (maker === undefined || runs(maker) === (firm === undefined ? ownerId : runs(firm)))
    return undefined;
  return `propose_agreement(template="supply", my_side="pay", to_person="${runs(maker)}", their_enterprise_id="${maker}"${firm === undefined ? '' : `, as_enterprise_id="${firm}"`}, commodity="<做成什么>", quantity=<几份>, unit_price_yuan=<每份加工费>, due_time="<哪天几点>", text="<要说的话>")`;
}

/** What lies with others that is theirs, and with them that is others', each lot by its account. */
export function entrustedLines(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
): readonly string[] {
  const mine = new Set(partyIdsFor(state, actorId).filter((id) => id !== TOWN_PARTY));
  const name = namesOf(state, manifest, actorId);
  // Never more than there is: what is written here can be asked for.
  const units = (one: number) => String(Math.floor(one * 100 + 1e-6) / 100);
  const orders = firmOrdersOf(state.agreements);
  return entrustedLots(state.world).flatMap(({ holderId, ownerId, commodity, goods }) => {
    const [theirs, holds] = [mine.has(ownerId), mine.has(holderId)];
    if (!theirs && !holds) return [];
    const { held, given, used, back, spoiled } = goods;
    const account = [
      ...(given > 0 ? [`交来 ${units(given)}`] : []),
      ...(used > 0 ? [`做活用掉 ${units(used)}`] : []),
      ...(goods.made > 0 ? [`用来料做成 ${units(goods.made)}`] : []),
      ...(back > 0 ? [`交还 ${units(back)}`] : []),
      ...(spoiled > 0 ? [`放坏 ${units(spoiled)}`] : []),
    ].join('，');
    const ordered = (orders?.[parseEnterprisePartyId(holderId) ?? ''] ?? []).some(
      ({ buyerId }) => buyerId === ownerId,
    );
    const toMake =
      theirs || ordered || toHaveItMade(state.world, { ownerId, holderId }) === undefined
        ? ''
        : '；要做成东西交回去、收加工费，就约一份 supply，单价写加工费';
    const call = `transfer_pay(to_account="${ownerId}", commodity="${commodity}", quantity=${units(held)}`;
    return [
      `${name(holderId)}那里有${name(ownerId)}的 ${commodity} ${units(held)}（${account}）${
        Number(units(held)) === 0
          ? ''
          : theirs
            ? `；要拿回来：${call})`
            : `；不是店里的货，交还：${call}${parseEnterprisePartyId(holderId) === undefined ? '' : `, as_enterprise_id="${parseEnterprisePartyId(holderId)}"`})${toMake}`
      }`,
    ];
  });
}
