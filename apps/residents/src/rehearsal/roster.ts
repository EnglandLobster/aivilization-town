/**
 * What each table must show because the town has it: an entry is something that exists or is open
 * now, and the words that show it (any one of them). Read from the state alone, so a table that
 * forgets a kind of record, or is empty while others send residents to it, is found out.
 */
import { legalCapacityOf, type OpenSocietyRuntime, type ToolArgs } from '@aivilization/worker';

type Entry = { readonly what: string; readonly shownBy: readonly (string | RegExp)[] };
type Topic = ToolArgs<'query_table'>['topic'];
type Town = Pick<OpenSocietyRuntime, 'state' | 'manifest'>;

const entry = (what: string, ...shownBy: readonly (string | RegExp | undefined)[]): Entry => ({
  what,
  shownBy: shownBy.filter((one): one is string | RegExp => one !== undefined && one !== ''),
});
type Deed = { readonly propertyId: string; readonly holderId: string };
const deeds = (state: Town['state']): Readonly<Record<string, Deed>> =>
  (
    state.world as unknown as {
      readonly w3Property?: {
        readonly property?: { readonly records?: Readonly<Record<string, Deed>> };
      };
    }
  ).w3Property?.property?.records ?? {};
const OVER = new Set(['completed', 'cancelled', 'refunded', 'settled', 'declined', 'withdrawn']);

export const ROSTER: Readonly<
  Partial<Record<Topic, (town: Town, actorId: string) => readonly Entry[]>>
> = {
  market: ({ state }, me) => [
    ...Object.values(state.world.residentCommerce?.offers ?? {})
      .filter((offer) => offer.active && offer.counter === true && (offer.shelf ?? 0) >= 1)
      .map((offer) => entry('柜台在卖的货', offer.id)),
    ...Object.values(state.world.residentCommerce?.orders ?? {})
      .filter((order) => [order.buyerId, order.sellerId].includes(me) && !OVER.has(order.status))
      .map((order) => entry('我没办完的订单', order.id)),
  ],
  jobs: ({ state, manifest }, me) => {
    const { world } = state;
    const seats = world.publicLabor?.configuration.occupationSeats ?? {};
    const adult = legalCapacityOf(state, me) === 'full';
    if (!adult) return [];
    return [
      ...Object.entries(seats)
        .filter(
          ([post, count]) =>
            Object.values(world.agents).filter((agent) => agent.job === post).length < count,
        )
        .map(([post]) => entry('空着的公职', post)),
      ...Object.values(world.enterprises)
        .filter(
          (firm) =>
            firm.status === 'active' &&
            Math.min(firm.jobPosting?.openSlots ?? 0, firm.maxEmployees) >
              firm.employeeAgentIds.length,
        )
        .map((firm) => entry('在招人的店', firm.enterpriseId)),
      ...(manifest.townDefinition?.gen2?.outwork?.destinations ?? []).map((place) =>
        entry('外地的活', place.id),
      ),
    ];
  },
  business: ({ state }) =>
    Object.values(state.world.enterprises)
      .filter((firm) => firm.status === 'active')
      .map((firm) => entry('开着的店', firm.enterpriseId)),
  places: ({ state }) =>
    Object.values(state.world.locations).map((place) => entry('地点', place.locationId)),
  people: ({ state }, me) =>
    Object.keys(state.world.agents)
      .filter((id) => id !== me && state.residents[id]?.deceased === undefined)
      .map((id) => entry('住在镇上的人', id)),
  agreements: ({ state }, me) => [
    ...Object.values(state.agreements?.agreements ?? {})
      .filter(
        (one) =>
          [one.proposerId, one.counterpartyId].includes(me) &&
          (one.status === 'open' || one.status === 'accepted'),
      )
      .map((one) => entry('我的约定', one.id)),
    ...Object.values(state.agreements?.obligations ?? {})
      .filter((one) => [one.debtorId, one.creditorId].includes(me) && one.status === 'open')
      .map((one) => entry('我没了结的欠账', one.id)),
  ],
  messages: ({ state }, me) =>
    (state.residents[me]?.unreadMessageIds ?? []).map((id) => entry('没看的私信', id)),
  board: ({ state }) =>
    Object.values(state.information.spaces)
      .filter((space) => space.visibility === 'public')
      .map((space) => entry('公开版块', space.id)),
  property: ({ state }, me) =>
    Object.values(deeds(state))
      .filter((one) => one.holderId === me)
      .map((one) => entry('我的房产', one.propertyId)),
  gov: ({ state }) =>
    Object.values(state.world.publicGovernance?.authority.offices?.seats ?? {}).flatMap((seat) =>
      seat.holder === undefined ? [] : [entry('现任官员', seat.holder.residentId)],
    ),
  online: ({ state }, me) =>
    Object.values(state.world.onlineTrade?.orders ?? {})
      .filter((one) => one.buyerId === me && !OVER.has(one.status))
      .map((one) => entry('我的网购单', one.id)),
  calendar: ({ manifest }) =>
    manifest.townDefinition?.gen2?.marketCalendar === undefined
      ? []
      : [
          entry('今天是农历几号（集日按农历排）', /today=[^|]*农历/u),
          entry('下一个集日', 'market_day'),
        ],
};
