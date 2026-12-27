/**
 * People who move here during the rehearsal: everybody asked says yes. The first is hired face to
 * face by a shopkeeper and rents a room, the second finds nothing for them and leaves again. The
 * others live like everybody else, by what the town tells them. Their first steps are the ones the
 * brief of somebody without a job or a home wrote out.
 */
import type { OpenSocietyRuntime } from '@aivilization/worker';
import { serviceStateOf } from '@aivilization/world';
import { isAt, type Deal, type Step } from './dealers';
import { shopkeepers } from './builders';

type State = OpenSocietyRuntime['state'];

const homeOf = (state: State, id: string) =>
  state.world.agents[id]?.residenceLocationId ?? undefined;

/** Two who arrive on the first morning, and who hires one of them. */
export function newcomersOf(runtime: OpenSocietyRuntime): readonly Deal[] {
  const terms = runtime.townDefinition.w3?.outsideCandidates;
  const { world } = runtime.state;
  // Those with the fullest shelves deal with each other, the last ones build.
  const boss = shopkeepers(world)[3];
  const firm = Object.values(world.enterprises).find((one) => String(one.ownerAgentId) === boss);
  if (terms === undefined || boss === undefined || firm?.placeId === undefined) return [];
  const [stays, leaves] = [`${terms.idPrefix}-0001`, `${terms.idPrefix}-0002`] as const;
  const gate = terms.arrivalPlaceId;
  const offered = (state: State, template: string, by: string) =>
    Object.values(state.agreements?.agreements ?? {}).find(
      (one) => one.proposerId === by && one.templateId === template,
    );
  const lease = (state: State) =>
    Object.values(state.agreements?.agreements ?? {}).find(
      (one) =>
        one.proposerId === stays &&
        one.legs.some((leg) => leg.kind === 'act' && leg.operation === 'place.rent'),
    );
  const arrives = (who: string): Step => ({
    who,
    brings: '到了镇口',
    reached: (state) => state.world.agents[who] !== undefined,
    call: () => ({ name: 'wait_until', args: { summary: '等着' } }),
  });
  const landlordIn = (state: State) => lease(state)?.counterpartyIds[0];
  return [
    {
      name: '搬来的人：当面受雇、租房、搬进去',
      hours: 48,
      fills: {
        text: '租您家一张床，住十天，二十块。',
        every_days: 5,
        amount_yuan: 20,
        quantity: 1,
        until_time: '10 天后',
      },
      steps: [
        arrives(stays),
        {
          who: boss,
          brings: '老板去见他',
          reached: (state) => isAt(state, boss, state.world.agents[stays]?.locationId ?? undefined),
          call: () => ({ name: 'go_to', args: { destination: stays } }),
        },
        {
          who: boss,
          brings: '老板贴出招工',
          reached: (state) => {
            const now = state.world.enterprises[firm.enterpriseId]!;
            return (now.jobPosting?.openSlots ?? 0) > firm.employeeAgentIds.length;
          },
          call: () => ({
            name: 'job_employment',
            args: {
              action: 'post_job',
              firm_id: firm.enterpriseId,
              open_slots: firm.employeeAgentIds.length + 1,
              daily_wage_yuan: 120,
            },
          }),
        },
        {
          who: boss,
          brings: '老板提出雇他',
          reached: (state) => offered(state, 'employ', boss) !== undefined,
          call: () => ({
            name: 'job_employment',
            args: {
              action: 'hire',
              firm_id: firm.enterpriseId,
              employee_id: stays,
              text: '来我店里做工，一天 120 元。',
              occupation_name: firm.occupationName,
              daily_wage_yuan: 120,
              payday_days: 1,
              until_time: '20 天后',
            },
          }),
        },
        {
          who: stays,
          brings: '他答应，进了名册',
          reached: (state) =>
            state.world.enterprises[firm.enterpriseId]!.employeeAgentIds.map(String).includes(
              stays,
            ),
          written: (state) =>
            new RegExp(`ref_id="${offered(state, 'employ', boss)?.id}", answer="accept"`, 'u'),
        },
        {
          who: stays,
          brings: '他照简报去找房主',
          reached: (state) =>
            Object.values(state.world.agents).some(
              (one) =>
                String(one.agentId) !== boss &&
                String(one.agentId) !== stays &&
                homeOf(state, String(one.agentId)) !== undefined &&
                isAt(state, stays, one.locationId ?? undefined) &&
                one.locationId !== gate,
            ),
          written: () => /^go_to\(destination="[^"]+"\)$/u,
        },
        {
          who: stays,
          brings: '他提出租房',
          reached: (state) => lease(state) !== undefined,
          // The one he met before may have walked on: then he goes to them again.
          written: () => /template="rent"|^go_to\(destination="[^"]+"\)$/u,
        },
        {
          who: '房主',
          whoNow: landlordIn,
          brings: '房主答应',
          reached: (state) => lease(state)?.status === 'accepted',
          written: (state) => new RegExp(`ref_id="${lease(state)?.id}", answer="accept"`, 'u'),
        },
        {
          who: stays,
          brings: '他到了租下的房子',
          reached: (state) =>
            Object.values(serviceStateOf(state.world).useRights).some(
              (right) => right.customerId === stays && isAt(state, stays, right.locationId),
            ),
          written: () => /^go_to\(destination="[^"]+"\)$/u,
        },
        {
          who: stays,
          brings: '他搬进去',
          reached: (state) => homeOf(state, stays) !== undefined,
          // Gone to work in between, they go back there first.
          written: (state) => {
            const right = Object.values(serviceStateOf(state.world).useRights).find(
              (one) => one.customerId === stays && one.status === 'active',
            );
            return isAt(state, stays, right?.locationId)
              ? /action="home_move"/u
              : new RegExp(`^go_to\\(destination="${right?.locationId}"\\)`, 'u');
          },
        },
      ],
    },
    {
      name: '搬来的人：没找到合意的，自己离开',
      hours: 30,
      fills: {},
      steps: [
        arrives(leaves),
        {
          who: leaves,
          brings: '他离开了镇子',
          reached: (state) => state.residents[leaves]?.gone?.cause === 'left-town',
          call: () => ({ name: 'leave_town', args: { action: 'leave_for_good' } }),
        },
      ],
    },
  ];
}
