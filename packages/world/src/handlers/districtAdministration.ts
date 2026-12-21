/**
 * `district-administration-v1` world handlers (W4 block Ⅱ, RFC W4 §1 D13).
 *
 * A district office is a constitution `institution` with `scope.districtId`. The monthly
 * appropriation reads the scoped institution's enacted budget from the current constitution (so an
 * amendment that changes it changes the next appropriation) and moves money from the treasury into
 * the office's public budget account; nothing is paid that the treasury does not hold. An act is a
 * holder's public record inside the district, optionally paying a named party from the budget. The
 * office never taxes. The decisions are governance's; this edge builds the facts.
 */
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import {
  decideDistrictAct,
  decideDistrictAppropriation,
  fiscalPeriodIndex,
  fiscalPeriodLabel,
  openDistrictOffice,
  type ConstitutionTerms,
  type DistrictAdministrationTerms,
} from '@aivilization/governance';
import type { WorldProjection } from '../projection';
import type { TownDefinition } from '../townDefinition';
import { readW3InstitutionState } from '../w3InstitutionSidecar';
import { districtOfficeServiceKey, readW4MetroState, type W4OfficeState } from '../w4MetroApplier';
import type {
  DistrictActRecordedPayload,
  DistrictBudgetAppropriatedPayload,
} from '../w4MetroEvents';
import { eventBuilder, rejected, type W3Command, type W3HandlerResult } from './custody';
import { metroPlaceDistrict, residesInDistrict } from './publicServiceTiers';

type Builder = ReturnType<typeof eventBuilder>;
type PlaceFacts = Pick<TownDefinition, 'spatial' | 'w3'>;

const DAY_MS = 86_400_000;

/** The founding state of every office: opening holders who live in the district, budget 0. */
export function foundDistrictOffices(
  projection: WorldProjection,
  definition: PlaceFacts,
  terms: DistrictAdministrationTerms,
): Readonly<Record<string, W4OfficeState>> {
  return Object.fromEntries(
    terms.offices.map((office) => [
      office.officeId,
      {
        ...openDistrictOffice({
          terms: office,
          holderIds: office.openingHolderIds ?? [],
          residesInDistrict: (residentId) =>
            residesInDistrict(projection, definition, residentId, office.districtId),
        }),
        appropriated: {},
        spent: 0,
        register: {},
      },
    ]),
  );
}

/** The scoped institution's enacted annual budget in the current constitution. */
function enactedBudget(
  projection: WorldProjection,
  constitution: ConstitutionTerms | undefined,
  componentId: string,
): number {
  const current = readW3InstitutionState(projection)?.constitution?.components?.[componentId];
  const component = (current ??
    constitution?.openingComponents?.find((entry) => entry.componentId === componentId)) as
    | { readonly kind?: string; readonly budget?: number }
    | undefined;
  return component?.kind === 'institution' ? (component.budget ?? 0) : 0;
}

/** `district-budget-month-start`: appropriate each office's monthly budget from the treasury. */
export function districtBudgetFacts(
  projection: WorldProjection,
  builder: Builder,
  input: {
    readonly terms: DistrictAdministrationTerms;
    readonly constitution: ConstitutionTerms | undefined;
    readonly monthStart: number;
    readonly periodDays?: number;
    readonly basePeriod?: string;
    readonly commandId: string;
  },
): number {
  const offices = readW4MetroState(projection)?.offices ?? {};
  const period = fiscalPeriodLabel(
    fiscalPeriodIndex(input.monthStart, (input.periodDays ?? 30) * DAY_MS),
    input.basePeriod ?? '2024-01',
  );
  let treasury = projection.treasury ?? 0;
  let count = 0;
  for (const terms of input.terms.offices) {
    const office = offices[terms.officeId];
    if (office === undefined) continue;
    const decided = decideDistrictAppropriation({
      office,
      annualBudget: enactedBudget(projection, input.constitution, terms.componentId),
      treasury,
      alreadyAppropriated: office.appropriated[period] !== undefined,
    });
    if (!decided.accepted) continue;
    const amount = decided.value.amount;
    const payload: DistrictBudgetAppropriatedPayload = {
      officeId: office.officeId,
      districtId: office.districtId,
      period,
      amount,
      transaction: createMoneyTransfer({
        transactionId: `${input.commandId}:${office.officeId}:${period}`,
        reason: 'district-budget-appropriation',
        from: economicAccount('treasury', 'public-treasury'),
        to: economicAccount('public-service', districtOfficeServiceKey(office.officeId)),
        amount,
      }),
      at: input.monthStart,
    };
    builder.push('DistrictBudgetAppropriated', payload, input.monthStart);
    treasury -= amount;
    count += 1;
  }
  return count;
}

/** `district.act`: a holder's public act on a subject inside the district (paid from the budget). */
export function handleDistrictActCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly definition: PlaceFacts;
  readonly terms: DistrictAdministrationTerms;
  readonly officeId: string;
  readonly act: string;
  readonly subjectId?: string;
  readonly detail?: string;
  readonly payeeId?: string;
  readonly amount?: number;
}): W3HandlerResult {
  const officeTerms = input.terms.offices.find((office) => office.officeId === input.officeId);
  const office = readW4MetroState(input.projection)?.offices?.[input.officeId];
  if (officeTerms === undefined || office === undefined)
    return rejected('district:not-an-office-holder');
  const subjectDistrictId =
    input.subjectId === undefined
      ? office.districtId
      : metroPlaceDistrict(input.definition, input.subjectId);
  const payee = input.payeeId;
  if ((payee === undefined) !== (input.amount === undefined))
    return rejected('district:payee-and-amount');
  if (
    payee !== undefined &&
    input.projection.agents[payee] === undefined &&
    input.projection.enterprises[payee] === undefined
  )
    return rejected('district:unknown-payee');
  const decided = decideDistrictAct({
    office,
    terms: officeTerms,
    actorId: input.command.actorId,
    act: input.act,
    subjectDistrictId,
    actorResidesInDistrict: residesInDistrict(
      input.projection,
      input.definition,
      input.command.actorId,
      office.districtId,
    ),
    ...(input.amount === undefined ? {} : { cost: input.amount }),
  });
  if (!decided.accepted) return rejected(decided.reason);
  const cost = decided.value.cost;
  const transaction =
    payee !== undefined && cost > 0
      ? createMoneyTransfer({
          transactionId: `${input.command.id}:district-act`,
          reason: 'district-act-payment',
          from: economicAccount('public-service', districtOfficeServiceKey(office.officeId)),
          to:
            input.projection.enterprises[payee] !== undefined
              ? economicAccount('enterprise', payee)
              : economicAccount('agent', payee),
          amount: cost,
        })
      : undefined;
  const builder = eventBuilder(input.command);
  const payload: DistrictActRecordedPayload = {
    officeId: office.officeId,
    districtId: office.districtId,
    act: decided.value.act,
    actorId: input.command.actorId,
    ...(input.subjectId === undefined ? {} : { subjectId: input.subjectId }),
    ...(input.detail === undefined ? {} : { detail: input.detail }),
    at: input.command.issuedAt,
    ...(transaction === undefined ? {} : { cost, payeeId: payee!, transaction }),
  };
  builder.push('DistrictActRecorded', payload);
  return {
    status: 'accepted',
    events: builder.events,
    data: { officeId: office.officeId, act: decided.value.act, cost },
  };
}

/** A district office's public budget reading. */
export function districtBudgetReading(
  projection: WorldProjection,
  districtId: string,
):
  | {
      readonly officeId: string;
      readonly districtId: string;
      readonly holderIds: readonly string[];
      readonly budgetBalance: number;
      readonly spent: number;
      readonly appropriated: Readonly<Record<string, number>>;
      readonly register: W4OfficeState['register'];
    }
  | undefined {
  const office = Object.values(readW4MetroState(projection)?.offices ?? {}).find(
    (candidate) => candidate.districtId === districtId,
  );
  if (office === undefined) return undefined;
  return {
    officeId: office.officeId,
    districtId: office.districtId,
    holderIds: office.holderIds,
    budgetBalance: office.budgetBalance,
    spent: office.spent,
    appropriated: office.appropriated,
    register: office.register,
  };
}
