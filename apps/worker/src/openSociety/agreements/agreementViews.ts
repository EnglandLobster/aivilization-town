import { dayWageText } from '../dayWage';
import { homeToAskFor, propertyName } from '../housing/homeNames';
import { type EndLeaseRequest, type RentRequest } from '../housing/renting';
import { END_A_LEASE, RENT_A_PLACE } from '../housing/rentingCatalog';
/**
 * What a resident reads of the agreements context: the brief's "waiting for you" lines (the
 * addressed-request read model, `pendingRequestsFor`) and an agreement's terms in words. Lines are
 * short Chinese sentences with the record's short id as the handle; amounts in 元, times as
 * "第 N 天 HH:MM" (the human-units port). Only the parties (and a case's judge) see a record.
 */
import { explainRefusal } from '../aiNative/refusals';
import { dayLengthOfState } from '../aiNative/selfHeal';
import { refusalCodeOf, type RefusalReason } from '@aivilization/sim-core';
import { acceptRefusal } from '../lifeCourse/legalCapacity';
import {
  agreementParties,
  depositsHeld,
  isBetweenSeveral,
  moneyOf,
  paidBefore,
  paymentsNotSaid,
  paymentTotals,
  respondToAgreement,
  securityFor,
  unsignedIn,
  type Agreement,
  type AgreementLeg,
  type Case,
  bankLoansOf,
  calledOff,
  courtMaySign,
  isHeard,
  type AgreementsState,
  type Obligation,
  type Payment,
} from '@aivilization/agreements';
import {
  builtPlaces,
  parseEnterprisePartyId,
  permitsOf,
  propertyRegistryOf,
  resolveAgentResidenceLocationId,
  resolveResidentialOccupancy,
  serviceStateOf,
  w3PropertyStateOf,
  TOWN_PARTY,
} from '@aivilization/world';
import type { ServiceUseRightGrant } from '@aivilization/services';
import type { WorldCommandPolicies } from '@aivilization/world';
import { bondsBetween } from './bonds';
import { paymentName, paymentsAmong } from './payments';
import { presentAtPlace } from '../nearby/nearbyIndex';
import { buildCalls, buildingLines } from '../property/buildingLines';
import { officeDeciding } from '../property/context';
import { houseTypesOf } from '../property/houseTypes';
import { ToolRefusal } from '../arguments';
import { residentIdentity } from '../residentIdentity';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { timeText, yuanText } from '../units/humanUnits';
import { practiceText } from '../workPractice';
import {
  agreementRulesOf,
  caseJudgeOf,
  dayLengthOf,
  partyIdsFor,
  personOfParty,
  townRepresentativeOf,
} from './agreementPolicy';
import {
  clip,
  dueText,
  hasCashFor,
  namesOf,
  obligationWhat,
  owedOn,
  paidText,
  type Names,
} from './obligationWords';
import { landBeside, rentsBeside } from '../property/landWords';
import { recurringOf } from './regularCharges';
import { settleLegs } from './settlement';
import { owesRent, shopRentNow } from '../housing/townLeases';
import { carriageOf } from '../trade/deals';
import { termOf } from './termsOver';
import { performAgreedAct } from './actPort';
import { townDefinitionOf } from '../townDefinition';
import { sameShift } from '../routines/routineSpec';

/** Who rents what, how much of it and until when; undefined: the act is something else. */
function rentLine(
  leg: Extract<AgreementLeg, { kind: 'act' }>,
  name: Names,
  day: number,
  place: (id: string) => string,
): string | undefined {
  if (leg.operation === END_A_LEASE)
    return `提前退租，租约 ${(leg.payload as unknown as EndLeaseRequest).leaseId} 签成就作废，还没到期的租金不用再付，押金照这份约定退，没写退的归房东`;
  if (leg.operation !== RENT_A_PLACE) return undefined;
  const { asset, from, to, beds, tenantId } = leg.payload as unknown as RentRequest;
  const what = place(asset.id);
  return `${name(tenantId)}租用${what}${beds === undefined ? '（整处，租期内不能再租给别人）' : `的 ${beds} 张床`}，${timeText(from, day)} 到 ${timeText(to, day)}`;
}

/** What the habit is, its place by name: an ID cut short is no place at all. */
export const habitText = (
  { spec, summary }: Extract<AgreementLeg, { kind: 'habit' }>,
  place: (id: string) => string,
): string =>
  typeof spec.placeId === 'string' ? summary.replace(spec.placeId, place(spec.placeId)) : summary;

/** One leg from the viewer's side: "你付 500 元", "对方第 33 天 18:00 前还你 520 元". */
export function legLine(
  leg: AgreementLeg,
  name: Names,
  day: number,
  place: (id: string) => string,
): string {
  const before = paidBefore(leg);
  const money = moneyOf(leg);
  return before === 0 || money === undefined
    ? termsOfLeg(leg, name, day, place)
    : `${termsOfLeg(leg, name, day, place)}（${name(money.from)}以前已经付过 ${yuanText(before)}，算在里面，${before < money.cents ? `只再付 ${yuanText(money.cents - before)}` : '不再付了'}）`;
}

function termsOfLeg(
  leg: AgreementLeg,
  name: Names,
  day: number,
  place: (id: string) => string,
): string {
  if (leg.kind === 'act') return `办理：${rentLine(leg, name, day, place) ?? leg.summary}`;
  const who = name(leg.from);
  const whom = name(leg.to);
  if (leg.kind === 'habit') return `${who}从此按习惯：${clip(habitText(leg, place), 60)}`;
  if (leg.kind === 'employ')
    return `${who}雇${whom}在${name(leg.enterpriseId)}做${leg.occupation}，日薪 ${yuanText(leg.dailyCents)}（按上工时长算，店里有钱当天付），每 ${Math.round(leg.everyMs / day)} 天镇上把欠的工钱结清，干到 ${timeText(leg.until, day)}`;
  if (leg.kind === 'pledge')
    return `${who}以${leg.asset.kind === 'goods' ? `${leg.asset.commodity} ${leg.asset.quantity}` : `房产 ${place(leg.asset.propertyId)}`}作押给${whom}（违约后${whom}可收走抵债）`;
  const when = leg.due === undefined ? '当场' : `${timeText(leg.due, day)} 前`;
  const { repeat } = leg;
  const priceCents = leg.kind === 'pay' ? leg.amountCents : leg.priceCents;
  const dates =
    repeat === undefined
      ? when
      : `从 ${timeText(leg.due!, day)} 起每 ${Math.round((repeat.everyMs / day) * 100) / 100} 天一次、共 ${repeat.count} 次，`;
  const each = repeat === undefined ? '' : '每次';
  const total =
    repeat === undefined || priceCents === undefined
      ? ''
      : `，${repeat.count} 次合计 ${yuanText(priceCents * repeat.count)}`;
  if (leg.kind === 'pay' && leg.deposit !== undefined)
    return `${who}${dates}${leg.deposit === 'given' ? '付给' : '退给'}${whom}押金 ${yuanText(leg.amountCents)}`;
  if (leg.kind === 'pay')
    return `${who}${dates}${each}付给${whom} ${yuanText(leg.amountCents)}${total}`;
  if (leg.kind === 'deliver') {
    const price =
      priceCents === undefined
        ? ''
        : `，货到${whom}付 ${yuanText(priceCents)}（单价 ${yuanText(Math.round(priceCents / leg.quantity))}）`;
    const stays = leg.stays === true ? `，货还是${who}的，${whom}只是保管、加工，不付货款` : '';
    return `${who}${dates}${each}交给${whom} ${leg.commodity} ${leg.quantity}${price}${total}${stays}`;
  }
  const where = leg.placeId === undefined ? '' : `在${place(leg.placeId)}`;
  const pay = priceCents === undefined ? '' : `，${whom}确认做到了就付 ${yuanText(priceCents)}`;
  return `${who}${dates}${where}${each}为${whom}做到「${clip(leg.text, 40)}」${pay}${total}`;
}

/** A place, or a home by the name everybody has for it. */
const placeNames =
  (state: OpenSocietyState, manifest: Pick<OpenSocietyManifest, 'townDefinition'>) =>
  (id: string): string =>
    state.world.locations[id]?.name ?? propertyName(state.world, manifest.townDefinition, id);

/** What the town knows of whether the one who promised a deed came to where it is done. */
export function attendanceText(
  state: OpenSocietyState,
  o: Obligation,
  name: Names,
  day: number,
): string | undefined {
  if (o.content.kind !== 'deed' || o.content.placeId === undefined) return undefined;
  if (state.nearby === undefined) return undefined;
  const { placeId } = o.content;
  const stays = (state.agreements?.attendance?.[o.id] ?? []).map(
    ({ from, to }) => `${timeText(from, day)} 到 ${timeText(to, day)}`,
  );
  const here = state.residents[o.debtorId]?.presence;
  if (here?.locationId === placeId) {
    const from = timeText(Math.max(here.arrivedAt, o.createdAt), day);
    const left = state.world.transitByAgent?.[o.debtorId]?.departedAt;
    if (presentAtPlace(state, o.debtorId, placeId)) stays.push(`${from} 起一直在`);
    else if (left !== undefined) stays.push(`${from} 到 ${timeText(left, day)}`);
  }
  const who = name(o.debtorId);
  const where = state.world.locations[placeId]?.name ?? placeId;
  return stays.length === 0
    ? `镇上的记录：约好以后${who}没到过${where}`
    : `镇上的记录：${who}在${where}的时间是 ${stays.slice(-4).join('、')}`;
}

/** The same as a table's field, only where the town has something to say. */
export function attended(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  o: Obligation,
  viewer: string,
  day: number,
): { readonly attendance?: string } {
  const attendance = attendanceText(state, o, namesOf(state, manifest, viewer), day);
  return attendance === undefined ? {} : { attendance };
}

const SOON_DAYS = 3;

const canPayNow = (state: OpenSocietyState, actorId: string, o: Obligation): boolean =>
  o.content.kind === 'money' &&
  o.debtorId === actorId &&
  o.content.amountCents <= (state.world.agents[actorId]?.balance ?? 0);

type Signers = Pick<Agreement, 'proposerId' | 'counterpartyIds'>;

/** The payments made before that are part of a deal: which they are, as both can look them up. */
export function countedText(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  policies: Pick<WorldCommandPolicies, 'calendar'>,
  legs: readonly AgreementLeg[],
  viewer: string,
): readonly string[] {
  const counted = new Map<string, number>();
  for (const leg of legs)
    for (const { paymentId, cents } of ('paid' in leg ? leg.paid : undefined) ?? [])
      counted.set(paymentId, (counted.get(paymentId) ?? 0) + cents);
  if (counted.size === 0) return [];
  const say = paymentText(state, manifest, policies, viewer);
  const which = paymentsAmong(state).flatMap((one) => {
    const cents = counted.get(one.id);
    if (cents === undefined) return [];
    return [cents === one.cents ? say(one) : `${say(one)}里的 ${yuanText(cents)}`];
  });
  return [`算进这份、不再付一次的：${which.join('、')}`];
}

/** What went the same way before and is not part of an offer: whoever signs reads that it is not. */
function notCountedText(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  policies: Pick<WorldCommandPolicies, 'calendar'>,
  { id, legs }: Pick<Agreement, 'id' | 'legs'>,
  viewer: string,
): readonly string[] {
  if (state.agreements === undefined) return [];
  const payments = paymentsAmong(state);
  const say = paymentText(state, manifest, policies, viewer);
  const given = payments.filter(({ forId }) => forId === id);
  const other = paymentsNotSaid(state.agreements, legs, payments, id);
  return [
    ...(given.length === 0 ? [] : [`提出以后为它付的，签成时算进去：${given.map(say).join('、')}`]),
    ...(other.length === 0
      ? []
      : [
          `没有算进这份的：${other.map(say).join('、')}；要算进去，就另提一份写上 ref_id="${id}" 和 already_paid=[${other.map(({ no }) => `"${paymentName(no)}"`).join(', ')}]`,
        ]),
  ];
}

/** One payment outside a deal: who gave whom how much, when, and what they wrote. */
const paymentText =
  (
    state: OpenSocietyState,
    manifest: OpenSocietyManifest,
    policies: Pick<WorldCommandPolicies, 'calendar'>,
    viewer: string,
  ) =>
  ({ no, from, to, cents, at, note }: Payment): string => {
    const name = namesOf(state, manifest, viewer);
    return `${paymentName(no)}（${timeText(at, dayLengthOf(policies))}，${name(from)}转给${name(to)} ${yuanText(cents)}${note.trim() === '' ? '' : `「${clip(note, 30)}」`}）`;
  };

/**
 * What an agreement binds its parties to, whole, as `viewer` reads it. Between several it is their
 * table: every payment, what each of them pays and receives in all (counted by the town, never
 * written by anybody), and that nothing beside the table is carried out for them.
 */
export function termsText(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  policies: Pick<WorldCommandPolicies, 'calendar'>,
  agreement: Signers &
    Pick<Agreement, 'id' | 'legs' | 'replaces'> &
    Partial<Pick<Agreement, 'status'>>,
  viewer: string,
): string {
  const { legs, status = 'open' } = agreement;
  const instead = [
    ...countedText(state, manifest, policies, legs, viewer),
    ...(status === 'open'
      ? [
          ...notCountedText(state, manifest, policies, agreement, viewer),
          ...replacedText(state, manifest, policies, agreement, viewer),
        ]
      : []),
  ];
  if (!isBetweenSeveral(agreement) || legs.some((leg) => leg.kind !== 'pay'))
    return `约定写的是：${[...legTexts(state, manifest, policies, legs, viewer), ...instead, ...(status === 'open' ? goingBeside(state, manifest, legs) : [])].join('；')}`;
  const parties = agreementParties(agreement);
  const full = namesOf(state, manifest, viewer);
  // Everybody is introduced by name and ID once; the rows after that say the name alone.
  const alone = (id: string) => full(id).replace(/（[^）]*）$/u, '');
  const name: Names = (id) =>
    parties.some((other) => other !== id && alone(other) === alone(id)) ? full(id) : alone(id);
  const day = dayLengthOf(policies);
  const rows = legs.map((leg) => legLine(leg, name, day, placeNames(state, manifest)));
  const paysTown = legs.some((leg) => leg.kind === 'pay' && leg.to === TOWN_PARTY);
  const totals = paymentTotals(legs, paysTown ? [...parties, TOWN_PARTY] : parties).map(
    ({ id, pays, receives }) => `${name(id)}共付 ${yuanText(pays)}、共收 ${yuanText(receives)}`,
  );
  return `签约的人：${parties.map(full).join('、')}。付款表：${rows.join('；')}。镇上算的合计：${totals.join('；')}。到期镇上只照这张表自动划账，不垫钱，谁拿不出就是谁欠着收钱的人；没写进表的话，镇上不会自动执行${instead.map((one) => `。${one}`).join('')}`;
}

/** What is over the moment an offer is signed that takes the place of a deal, and what stays owed. */
function replacedText(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  policies: Pick<WorldCommandPolicies, 'calendar'>,
  agreement: Signers & Pick<Agreement, 'legs' | 'replaces'>,
  viewer: string,
): readonly string[] {
  const s = state.agreements;
  const { replaces } = agreement;
  if (s === undefined || replaces === undefined) return [];
  const name = namesOf(state, manifest, viewer);
  const day = dayLengthOf(policies);
  const one = (o: Obligation) =>
    `${o.id}（${timeText(o.dueAt, day)}，${name(o.debtorId)}给${name(o.creditorId)} ${obligationWhat(o, name)}）`;
  const back = (events: ReturnType<typeof calledOff>) =>
    events.flatMap((e) =>
      e.type === 'ObligationChanged' &&
      e.change === 'created' &&
      e.obligation.content.kind === 'money'
        ? [
            `先付的 ${yuanText(e.obligation.content.amountCents)}由${name(e.obligation.debtorId)}退给${name(e.obligation.creditorId)}，镇上自动划`,
          ]
        : [],
    );
  const time = s.obligations[replaces];
  if (time === undefined && s.agreements[replaces]?.status !== 'accepted')
    return [`代替 ${replaces}`];
  const events = calledOff(s, agreement, state.world.clock.now, 0);
  if (time !== undefined)
    return [`签成 ${one(time)}这一次就免了，这份约定别的照旧`, ...back(events)];
  if (events.some((e) => e.type === 'AgreementChanged' && e.change === 'shortened')) {
    const begins = Math.min(
      ...agreement.legs.map((leg) => ('due' in leg ? (leg.due ?? Infinity) : Infinity)),
    );
    return [
      `${timeText(begins, day)} 以前的照 ${replaces} 办，从那时起换成这份，${replaces} 就停`,
      ...back(events),
    ];
  }
  const off = new Set(
    events.flatMap((e) => (e.type === 'ObligationChanged' ? [e.obligation.id] : [])),
  );
  const stays = s.openObligations
    .map((id) => s.obligations[id]!)
    .filter(
      ({ id, source, content }) =>
        source.kind === 'agreement' &&
        source.id === replaces &&
        content.kind !== 'wages' &&
        !off.has(id),
    );
  return [
    `签成 ${replaces} 当场就停，往后的都不用再办${stays.length === 0 ? '' : `；到期还没了结的照旧：${stays.map(one).join('、')}`}`,
    ...back(events),
  ];
}

/** What a job takes the place of, and what places and ground go for beside what is let or sold. */
function goingBeside(
  { world, agreements }: OpenSocietyState,
  { townDefinition }: Pick<OpenSocietyManifest, 'townDefinition'>,
  legs: readonly AgreementLeg[],
): readonly string[] {
  return legs.flatMap((leg) => {
    // Signed again with one of the staff (`settlement.ts`): nobody has to give notice first.
    if (leg.kind === 'employ')
      return Object.values(agreements?.agreements ?? {}).flatMap((had) =>
        had.status === 'accepted' &&
        had.legs.some(
          (one) =>
            one.kind === 'employ' && one.enterpriseId === leg.enterpriseId && one.to === leg.to,
        )
          ? [`签成就换掉现在这份工作的约定 ${had.id}，不用先离职`]
          : [],
      );
    if (leg.kind !== 'act') return [];
    const record = (id: string) => propertyRegistryOf(world).records[id];
    const placeOf = (parcelId: string | undefined) =>
      [
        ...(townDefinition?.society.housing.assignment.permit?.homes ?? []),
        ...builtPlaces(world),
      ].find((one) => one.parcelId === parcelId)?.locationId;
    if (leg.operation === RENT_A_PLACE) {
      const { asset } = leg.payload as unknown as RentRequest;
      const placeId = asset.kind === 'space' ? asset.id : placeOf(record(asset.id)?.parcelId);
      const said = placeId === undefined ? undefined : rentsBeside(world, townDefinition, placeId);
      return said === undefined ? [] : [said];
    }
    if (leg.operation !== 'property.sell') return [];
    const parcelId = record(String(leg.payload['propertyId']))?.parcelId;
    if (parcelId === undefined) return [];
    const lives = world.locations[placeOf(parcelId) ?? '']?.kind === 'residence';
    const use =
      townDefinition?.w3?.landGrant?.parcels?.find((one) => one.parcelId === parcelId)?.use ??
      (lives ? 'residential' : 'commercial');
    const said = landBeside(world, parcelId, use);
    return said === undefined ? [] : [said];
  });
}

/** Whose signature an open agreement between several still waits for, and what that means. */
export function waitingForText(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  agreement: Agreement,
  viewer: string,
): string {
  const name = namesOf(state, manifest, viewer);
  return `还差${unsignedIn(agreement).map(name).join('、')}没签；全部签了才生效，在那以前谁也不欠谁`;
}

/** How goods get from one town to another under a deal, and who pays for that; nothing in one town. */
const byLorryText = (
  town: Parameters<typeof carriageOf>[0],
  leg: Parameters<typeof carriageOf>[1],
  name: Names,
): string => {
  const carriage = carriageOf(town, leg);
  return carriage === undefined
    ? ''
    : `（隔着镇，不用见面：到时装车发走，约 ${carriage.hours} 小时到；运费一次约 ${yuanText(carriage.freightCents)}，由${name(leg.to)}付）`;
};

const goodsByLorry = (
  town: Parameters<typeof carriageOf>[0],
  { content, debtorId, creditorId }: Obligation,
  name: Names,
): string =>
  content.kind === 'goods'
    ? byLorryText(town, { ...content, from: debtorId, to: creditorId }, name)
    : '';

/** Each leg as `viewer` reads it. */
export function legTexts(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  policies: Pick<WorldCommandPolicies, 'calendar'>,
  legs: readonly AgreementLeg[],
  viewer: string,
): readonly string[] {
  const name = namesOf(state, manifest, viewer);
  const shift = legs.find((leg) => leg.kind === 'habit' && leg.spec.kind === 'commute-work');
  const { leaveAt, workUntil } = (shift?.kind === 'habit' ? shift.spec : {}) as {
    readonly leaveAt?: string;
    readonly workUntil?: string;
  };
  return legs.map((leg) => {
    const line = legLine(leg, name, dayLengthOf(policies), placeNames(state, manifest));
    if (leg.kind === 'deliver') return `${line}${byLorryText({ state, manifest }, leg, name)}`;
    if (leg.kind === 'act' && leg.operation === RENT_A_PLACE) {
      const { asset } = leg.payload as unknown as RentRequest;
      const isWorkplace = state.world.locations[asset.id]?.activityAffinities.includes('work');
      return isWorkplace === true ? line : `${line}。这里只能住人，不能登记开店`;
    }
    if (leg.kind !== 'employ') return line;
    const trade = state.world.enterprises[leg.enterpriseId]?.industryTag;
    const paid = `${line}。日薪是${dayWageText(state.world, leg.dailyCents, { from: leaveAt, until: workUntil })}`;
    return trade === undefined
      ? paid
      : `${paid}（${name(leg.to)}在 ${trade} 这一行干过 ${practiceText(state.world, manifest.townDefinition, leg.to, trade)}）`;
  });
}

export const NO_JUDGE_YET = '眼下没有能审这件案子的人，县里指定以后就审';

/** Who bears the filing fee of a case just filed. */
export const feeLine = (fee: NonNullable<Case['fee']>): string =>
  fee.paidByFiler
    ? `立案费 ${yuanText(fee.amountCents)}已由你先交；谁输谁出，你赢了由对方连同判给你的钱一起还你`
    : `立案费 ${yuanText(fee.amountCents)}不用先交；判决时由输的一方交`;

/** What a ruling moved, as its judge reads it. */
export function transferLines(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  transfers: readonly {
    readonly from: string;
    readonly to?: string;
    readonly amountCents: number;
  }[],
  viewer: string,
): readonly string[] {
  const name = namesOf(state, manifest, viewer);
  return transfers.map(
    ({ from, to, amountCents }) =>
      `${name(from)}付给${name(to ?? TOWN_PARTY)} ${yuanText(amountCents)}`,
  );
}

export function borneLine(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  fee: { readonly from: string; readonly amountCents: number },
  viewer: string,
): string {
  return `立案费 ${yuanText(fee.amountCents)}由输的一方${namesOf(state, manifest, viewer)(fee.from)}出`;
}

/** What performing an obligation just moved, as the one who did it or confirmed it reads it. */
export function performedLine(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  o: Obligation,
  paid: boolean,
  viewer: string,
  /** Who of the home paid a bill in somebody else's name. */
  paidById?: string,
): string {
  const name = namesOf(state, manifest, viewer);
  const debtor = name(paidById ?? o.debtorId);
  const creditor = name(o.creditorId);
  if (o.content.kind === 'money') return `${debtor}付给${creditor} ${obligationWhat(o, name)}`;
  const price = o.priceCents === undefined ? undefined : yuanText(o.priceCents);
  const pay =
    price === undefined
      ? paidText(o, creditor)
      : paid
        ? `，${creditor}付了 ${price}${paidText(o, creditor)}`
        : `；${creditor}手头的钱不够，这 ${price}记为欠${debtor}的债（${o.id}.pay），有钱了镇上自动付，过了宽限期记违约`;
  return o.content.kind === 'goods'
    ? `${debtor}交给${creditor} ${obligationWhat(o, name)}${pay}`
    : `${debtor}为${creditor}做到了${obligationWhat(o, name)}${pay}`;
}

/** Lines for the obligations an accepted agreement opened, as each party will see them settle. */
export function openedObligationLines(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  policies: Pick<WorldCommandPolicies, 'calendar'>,
  events: readonly {
    readonly type: string;
    readonly change?: string;
    readonly obligation?: Obligation;
  }[],
  viewer: string,
): readonly string[] {
  const name = namesOf(state, manifest, viewer);
  const day = dayLengthOf(policies);
  const mine = new Set(partyIdsFor(state, viewer));
  const now = state.world.clock.now;
  // What was paid before it was signed is not to come (`countedText`).
  const done = new Set(
    events.flatMap(({ change, obligation }) => (change === 'fulfilled' ? [obligation?.id] : [])),
  );
  return events.flatMap((event) =>
    event.type === 'ObligationChanged' &&
    event.change === 'created' &&
    event.obligation !== undefined &&
    !done.has(event.obligation.id)
      ? [
          `${event.obligation.id}：${dueText(event.obligation, mine.has(event.obligation.debtorId), name, day, now)}${goodsByLorry({ state, manifest }, event.obligation, name)}`,
        ]
      : [],
  );
}

const BUSY_WITH: Partial<Record<string, string>> = {
  sleep: '对方正在睡觉',
  labor: '对方正在上班',
  travel: '对方正在路上',
  production: '对方正在忙生产',
};
const handOverBlocked = (cause: RefusalReason): string => {
  if (typeof cause !== 'string') {
    if (cause.code === 'agent-busy')
      return `${BUSY_WITH[cause.facts.activity] ?? '对方正忙'}，没法当面交货`;
    if (cause.code === 'goods-short')
      return `对方手上的货不够（${cause.facts.commodity}要 ${cause.facts.required}，只有 ${cause.facts.available}）`;
    if (cause.code === 'not-in-one-place') return '你们不在同一处，没法当面交货';
  }
  return '现在没法当面交货';
};

const acceptBlockedFromRefusal = (
  error: ToolRefusal,
  dayMs: number,
  /** What the resident calls a party; themselves and their firms are 你. */
  name: (partyId: string) => string,
): string => {
  const data = error.data ?? {};
  const { refused } = error;
  if (typeof refused !== 'string' && refused.code === 'goods-not-handed-over')
    return handOverBlocked(refused.facts.cause);
  if (error.reason === 'routine-overlap') {
    const other = data.other as { leaveAt?: string; workUntil?: string } | undefined;
    const hours =
      other?.leaveAt && other.workUntil ? `（${other.leaveAt}-${other.workUntil}）` : '';
    return `你已有一份时间重叠的上班习惯${hours}，答应会冲突`;
  }
  if (error.reason === 'routine-spec-incomplete') {
    const missing = Array.isArray(data.missing) ? data.missing.map(String).join('、') : '';
    return missing === ''
      ? '这项习惯的条件不全，答应也办不成'
      : `这项排班的条件不全（缺 ${missing}），答应也办不成`;
  }
  if (error.reason === 'routine-limit') {
    const max = typeof data.maxRoutines === 'number' ? `（最多 ${data.maxRoutines} 条）` : '';
    return `你的习惯数已到上限${max}，先停用或取消一条再答应`;
  }
  if (error.reason === 'habit-limit') {
    const max = typeof data.maxHabits === 'number' ? `（最多 ${data.maxHabits} 条）` : '';
    return `你的习惯数已到上限${max}，先停用或取消一条再答应`;
  }
  if (typeof refused !== 'string' && refused.code === 'settlement:payer-short')
    return `${name(refused.facts.payerId)}手头的钱不够当场付清`;
  return `现在答应办不成：${explainRefusal(refused, dayMs).message}`;
};

/**
 * Why accepting this open offer addressed to `actorId` would be refused right now, in the
 * resident's words — computed with the same pure decision and settlement check that `respond`
 * runs, so menus and the brief never offer an accept handle that can only fail. `undefined` means
 * accepting now is possible (settlement commits nothing here).
 */
export function agreementAcceptBlockedReason(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
  readonly agreement: Agreement;
}): string | undefined {
  const { state, manifest, policies, actorId, agreement } = input;
  const s = state.agreements;
  if (s === undefined || agreement.status !== 'open' || !unsignedIn(agreement).includes(actorId))
    return undefined;
  if (agreement.expiresAt <= state.world.clock.now) return '这份提议已经过期';
  if (acceptRefusal(state, actorId, agreement.legs) !== undefined) return undefined;
  const definition = townDefinitionOf(manifest);
  const decision = respondToAgreement({
    state: s,
    rules: agreementRulesOf(definition, policies),
    agreementId: agreement.id,
    actorId,
    accept: true,
    at: state.world.clock.now,
    payments: paymentsAmong(state),
  });
  if (!decision.ok)
    return refusalCodeOf(decision.reason) === 'agreement:payment-counted-already'
      ? explainRefusal(decision.reason, dayLengthOfState(state)).message
      : undefined;
  if (decision.immediate.length === 0) return undefined;
  try {
    settleLegs({
      state,
      manifest,
      legs: decision.immediate,
      agreementId: agreement.id,
      proposerId: agreement.proposerId,
      counterpartyIds: agreement.counterpartyIds,
      requestId: `preview:${agreement.id}`,
      ports: {
        policies,
        performAct: (act) => performAgreedAct({ ...act, manifest, definition, policies }),
      },
      before: { agreementEvents: decision.events },
      agreementLegs: agreement.legs,
    });
    return undefined;
  } catch (error) {
    if (error instanceof ToolRefusal)
      return acceptBlockedFromRefusal(
        error,
        dayLengthOfState(input.state),
        namesOf(state, manifest, actorId),
      );
    throw error;
  }
}

/**
 * Everything waiting for this resident's own answer, oldest first: offers to them, debts due soon
 * or defaulted, deeds owed to them that fell due (to confirm), cases against them or before them.
 */
export function pendingRequestLines(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  policies: WorldCommandPolicies,
  actorId: string,
): string[] {
  const s = state.agreements;
  if (s === undefined) return [];
  const name = namesOf(state, manifest, actorId);
  const day = dayLengthOf(policies);
  const now = state.world.clock.now;
  const lines: string[] = [];
  // What a firm they run owes or is owed is theirs to see to; what the town is owed is said once,
  // by debtor, to whoever acts for it.
  const mine = new Set(partyIdsFor(state, actorId).filter((id) => id !== TOWN_PARTY));
  for (const id of s.openAgreements) {
    const a = s.agreements[id]!;
    if (!unsignedIn(a).includes(actorId)) continue;
    // What they cannot sign is not theirs to answer (the same check their acceptance meets).
    if (acceptRefusal(state, actorId, a.legs) !== undefined) continue;
    if (a.status !== 'open' || a.expiresAt <= now) continue;
    // A shift the resident already keeps is said as such: answering it changes nothing.
    const kept = (state.residents[actorId]?.routines ?? []).filter((r) => r.status === 'active');
    const same = a.legs.some(
      (leg) =>
        leg.kind === 'habit' &&
        leg.from === actorId &&
        kept.some((routine) => sameShift(routine.spec, leg.spec)),
    );
    const blocked = agreementAcceptBlockedReason({
      state,
      manifest,
      policies,
      actorId,
      agreement: a,
    });
    const several = isBetweenSeveral(a);
    const answers =
      blocked === undefined
        ? `答应：respond_agreement(ref_id="${a.id}", answer="accept")；不答应：answer="decline"${several ? '，整份就作废' : ''}；条款要改就另提一份，写上 ref_id="${a.id}"${several ? '，前面的签名都作废，每个人重新签' : ''}`
        : `不答应：respond_agreement(ref_id="${a.id}", answer="decline")；等能办成再答应`;
    lines.push(
      `[${a.id}] ${name(a.proposerId)}提议「${a.text}」：${termsText(state, manifest, policies, a, actorId)}${several ? `。${waitingForText(state, manifest, a, actorId)}` : ''}${same ? '（你已经按这个班上工，答应了照旧，不会多出一条）' : ''}${blocked === undefined ? '' : `（现在先别答应：${blocked}）`}。${timeText(a.expiresAt, day)}前答复。${answers}`,
    );
  }
  for (const id of s.openObligations) {
    const o = s.obligations[id]!;
    const owes = mine.has(o.debtorId);
    if (!owes && !mine.has(o.creditorId)) continue;
    const soon = o.dueAt - now <= SOON_DAYS * day;
    const owedCents = owedOn(state, o);
    const due = dueText(
      o,
      owes,
      name,
      day,
      now,
      canPayNow(state, actorId, o),
      recurringOf(s, o),
      owedCents,
      hasCashFor(state, o),
    );
    if (o.content.kind === 'deed') {
      if (owes ? !soon || (o.dueAt <= now && o.priceCents === undefined) : o.dueAt > now) continue;
      const came = o.dueAt <= now ? attendanceText(state, o, name, day) : undefined;
      lines.push(
        `[${o.id}] ${name(o.debtorId)}答应为${name(o.creditorId)}做到${obligationWhat(o, name)}：${due}${came === undefined ? '' : `。${came}`}`,
      );
    } else if (o.content.kind === 'wages') {
      if (owedCents! > 0 && (o.status === 'defaulted' || (owes && soon)))
        lines.push(
          `[${o.id}] ${o.status === 'defaulted' ? `过了 ${timeText(o.dueAt, day)} 的发薪日没付清，已违约；` : ''}${due}`,
        );
    } else if (o.status === 'defaulted')
      lines.push(
        owes
          ? `[${o.id}] ${name(o.debtorId)}欠${name(o.creditorId)} ${obligationWhat(o, name)}，已违约（${timeText(o.dueAt, day)}到期），镇上不会再自动扣${canPayNow(state, actorId, o) ? `；要还：respond_agreement(ref_id="${o.id}", answer="pay")` : ''}`
          : `[${o.id}] ${name(o.debtorId)}欠${name(o.creditorId)} ${obligationWhat(o, name)}，已违约（可起诉：court_case(action="file", against="${o.id}", text="<发生了什么、要法官怎么判>")；也可宽限、豁免、转让${securityFor(s, o.id) === undefined ? '' : '或收走押品抵债'}）`,
      );
    else if (owes && soon)
      lines.push(
        `[${o.id}] ${name(o.debtorId)}欠${name(o.creditorId)} ${obligationWhat(o, name)}：${due}${goodsByLorry({ state, manifest }, o, name)}`,
      );
  }
  if (townRepresentativeOf(state.world) === actorId) lines.push(...owedToTown(s, name, day));
  lines.push(...endingSoon(state, name, actorId, day, manifest.townDefinition));
  for (const id of s.openCases) {
    const c = s.cases[id]!;
    if (mine.has(c.respondentId) && c.answer === undefined)
      lines.push(
        `[${c.id}] ${name(c.filerId)}就 ${subjectText(c.subject)} 起诉${name(c.respondentId)}：「${clip(c.claim, 50)}」，${timeText(c.answerBy, day)}前可以答辩，不说就照对方说的判：court_case(action="answer", case_id="${c.id}", text="<你的说法>")`,
      );
    else if (isHeard(c, now) && caseJudgeOf(state.world, c) === actorId)
      lines.push(judgeLine(state, manifest, c, name, day));
  }
  lines.push(
    ...permitLines(state, manifest, actorId, name),
    ...buildingLines(state, actorId, day, manifest.townDefinition?.gen2?.proficiency),
  );
  return lines;
}

/** What a job or a lease comes to on its last day, some days before, for both its sides. */
function endingSoon(
  state: OpenSocietyState,
  name: Names,
  actorId: string,
  day: number,
  definition: OpenSocietyManifest['townDefinition'],
): string[] {
  const { world } = state;
  const { now } = world.clock;
  const accepted = Object.values(state.agreements!.agreements).filter(
    ({ status }) => status === 'accepted',
  );
  return accepted.flatMap((agreement): string[] => {
    const people = [agreement.proposerId, ...agreement.counterpartyIds].map((id) =>
      personOfParty(world, id),
    );
    if (!people.includes(actorId)) return [];
    const term = termOf(state, agreement);
    if (term === undefined || term.until <= now || term.until - now > SOON_DAYS * day) return [];
    // To the whole minute after it: what begins then does not begin before the end.
    const until = timeText(Math.ceil(term.until / 60_000) * 60_000, day);
    if (term.kind === 'job') {
      const firm = world.enterprises[term.enterpriseId]?.name ?? term.enterpriseId;
      return [
        `[${agreement.id}] ${name(term.workerId)}在「${firm}」的合同 ${until}到期：到时工钱结清，${name(term.workerId)}就不再是店里的人；要接着干，到期后两个人再签一份`,
      ];
    }
    const { placeId, tenantId, beds } = term;
    const again = accepted.some((other) => {
      const next = other.id === agreement.id ? undefined : termOf(state, other);
      return (
        next?.kind === 'lease' &&
        next.tenantId === tenantId &&
        next.placeId === placeId &&
        next.until > term.until
      );
    });
    if (placeId === undefined || again) return [];
    const shopRent =
      agreement.proposerId === TOWN_PARTY && parseEnterprisePartyId(tenantId) !== undefined
        ? shopRentNow(world, definition, placeId)
        : undefined;
    // The town's shops are let on by themselves (`townLeases.ts`): the tenant is told what comes.
    if (shopRent !== undefined) {
      if (personOfParty(world, tenantId) !== actorId) return [];
      return [
        `[${agreement.id}] ${name(tenantId)}向镇上租的${world.locations[placeId]?.name ?? placeId}（${placeId}）${until}到期。${
          owesRent(state, agreement.id)
            ? '还欠着这里的租金，镇上不续租：到时候店要搬出来，先把欠的付清'
            : `不说话就按当时行情续 3 个月，眼下行情每月 ${yuanText(shopRent)}；不想续：propose_agreement(template="end", to_person="镇上", place_id="${placeId}", text="<为什么>")`
        }`,
      ];
    }
    const other = people.find((id) => id !== actorId)!;
    const place = `${world.locations[placeId]?.name ?? placeId}（${placeId}）`;
    const verb = tenantId === actorId ? 'rent' : 'rent_out';
    // The very home they have, where the lease names it; else one of the landlord's there.
    const leased = agreement.legs.flatMap((leg) => {
      const asset =
        leg.kind === 'act' && leg.operation === RENT_A_PLACE
          ? (leg.payload as unknown as RentRequest).asset
          : undefined;
      return asset?.kind === 'property' ? [propertyName(world, definition, asset.id)] : [];
    })[0];
    const landlord = tenantId === actorId ? other : actorId;
    const ref = leased ?? homeToAskFor(world, definition, placeId, landlord);
    const renewed = `propose_agreement(template="${verb}", to_person="${other}", place_id="${ref}"${beds === undefined ? '' : `, quantity=${beds}`}, amount_yuan=<每期付多少>, every_days=<几天一期>, times=<几期>, due_time="${until}", text="<续租>")`;
    return [
      `[${agreement.id}] ${name(tenantId)}租${place}的租约 ${until}到期，没有续签就到这天为止${world.locations[placeId]?.kind === 'residence' ? '，要搬出来' : ''}。要续：${renewed}`,
    ];
  });
}

/** So many debtors of the town are named to whoever acts for it, those who owe most first. */
const DEBTORS_NAMED = 5;

/** What people have failed to pay the town, rent and bills alike: nobody else can ask for it. */
function owedToTown(s: AgreementsState, name: Names, day: number): string[] {
  const by = new Map<string, Obligation[]>();
  for (const id of s.openObligations) {
    const one = s.obligations[id]!;
    if (one.creditorId === TOWN_PARTY && one.status === 'defaulted' && one.content.kind === 'money')
      by.set(one.debtorId, [...(by.get(one.debtorId) ?? []), one]);
  }
  const debtors = [...by]
    .map(([debtorId, owed]) => ({
      debtorId,
      owed: [...owed].sort((a, b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id, 'en')),
      cents: owed.reduce(
        (sum, { content }) => sum + (content.kind === 'money' ? content.amountCents : 0),
        0,
      ),
    }))
    .sort((a, b) => b.cents - a.cents || a.debtorId.localeCompare(b.debtorId, 'en'));
  if (debtors.length === 0) return [];
  const total = debtors.reduce((sum, { cents }) => sum + cents, 0);
  const named = debtors
    .slice(0, DEBTORS_NAMED)
    .map(
      ({ debtorId, owed, cents }) =>
        `${name(debtorId)} ${owed.length} 笔共 ${yuanText(cents)}（最早 ${owed[0]!.id}，${timeText(owed[0]!.dueAt, day)}到期）`,
    )
    .join('；');
  return [
    `欠镇公共账户、已经违约的有 ${debtors.length} 户，共 ${yuanText(total)}：${named}${debtors.length > DEBTORS_NAMED ? '；其余见 query_table(topic="agreements")' : ''}。你替镇上出面：起诉 court_case(action="file", against="<义务编号>", text="<怎么回事>")；免掉 respond_agreement(ref_id="<义务编号>", answer="forgive")`,
  ];
}

const ruleHead = (c: Case): string => `court_case(action="rule", case_id="${c.id}", text="<理由>"`;

/** A case as its judge reads it: both sides' words, the terms, what the town knows, how to rule. */
function judgeLine(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  c: Case,
  name: Names,
  day: number,
): string {
  const s = state.agreements!;
  const o = c.subject.kind === 'obligation' ? s.obligations[c.subject.id] : undefined;
  const agreement =
    c.subject.kind === 'agreement'
      ? s.agreements[c.subject.id]
      : o?.source.kind === 'agreement'
        ? s.agreements[o.source.id]
        : undefined;
  const lease =
    agreement?.status === 'accepted'
      ? Object.values(serviceStateOf(state.world).useRights).find(
          (right) => right.agreementId === agreement.id && right.status === 'active',
        )
      : undefined;
  const facts = [
    ...(agreement === undefined
      ? []
      : [
          `约定 ${agreement.id}：${agreement.legs.map((leg) => legLine(leg, name, day, placeNames(state, manifest))).join('；')}`,
        ]),
    ...(o === undefined
      ? []
      : [`${o.id} ${timeText(o.dueAt, day)} 到期，${STATUS_WORDS[o.status]}`]),
    ...(agreement === undefined
      ? []
      : depositsHeld(s, agreement.id).map(
          ({ debtorId, creditorId, content }) =>
            `押金 ${yuanText(content.amountCents)} 还在${name(debtorId)}手里，判之前镇上不退，判完到期照数退给${name(creditorId)}；要扣下一部分，就判${name(creditorId)}付给${name(debtorId)}`,
        )),
    ...(o === undefined
      ? []
      : [attendanceText(state, o, name, day)].filter((x) => x !== undefined)),
  ];
  if (lease?.locationId !== undefined) facts.push(lodgingText(state, lease, name));
  const amount = o?.priceCents ?? (o?.content.kind === 'money' ? o.content.amountCents : undefined);
  const offer =
    agreement !== undefined && courtMaySign(agreement, c.filerId)
      ? `让这份约生效，等于${name(c.respondentId)}签了字：${ruleHead(c)}, remedies=[{kind:"sign"}])；`
      : '';
  const rule = ruleHead(c);
  // The bank asks for the house and nothing else: a payment is not what this case can be ruled to.
  const orders =
    bankLoansOf(c, TOWN_PARTY).length > 0
      ? `判卖房还贷，还完剩下的钱归房主：${rule}, remedies=[{kind:"foreclose"}])`
      : `${offer}判${name(c.respondentId)}付钱：${rule}, remedies=[{kind:"transfer", amount_yuan:${amount === undefined ? '<元>' : amount / 100}}])${lease === undefined ? '' : `；了结租约，以后的租金不用再付：remedies 里加 {kind:"discharge", obligation_id:"${lease.agreementId}"}`}${bondsBetween(
          state,
          c.filerId,
          c.respondentId,
        )
          .map(
            ({ id, words }) =>
              `；${words.is}，${words.ends}：remedies=[{kind:"discharge", obligation_id:"${id}"}]`,
          )
          .join(
            '',
          )}；要${name(c.respondentId)}去做一件事：{kind:"order", text:"<做什么>", due_time:"<哪天前>"}`;
  return `[${c.id}] 可以判了，请你裁决：${name(c.filerId)}诉${name(c.respondentId)}（${subjectText(c.subject)}）。${name(c.filerId)}说：「${clip(c.claim, 200)}」；${c.answer === undefined ? `${name(c.respondentId)}到时间没有答辩` : `${name(c.respondentId)}说：「${clip(c.answer, 200)}」`}。${facts.length === 0 ? '' : `${facts.join('。')}。`}${orders}；驳回：remedies=[{kind:"dismiss"}]。镇上只执行 remedies 里写的，写在 text 里的只是理由。${c.fee === undefined ? '' : `立案费 ${yuanText(c.fee.amountCents)}由输的一方出，镇上自动算，不用写进判决；`}判了这件事就了结，不会再付第二次`;
}

/** What the town's register says of a lease somebody sues over: whether they live there, and who does. */
function lodgingText(
  { world }: OpenSocietyState,
  { customerId, locationId }: ServiceUseRightGrant,
  name: (id: string) => string,
): string {
  const place = world.locations[locationId!]!;
  if (place.kind !== 'residence') return `租的是${place.name}`;
  const tenant = world.agents[customerId];
  const lives =
    tenant !== undefined && resolveAgentResidenceLocationId(world, tenant) === locationId;
  const count = resolveResidentialOccupancy(world, place.locationId);
  return `镇上登记：${name(customerId)}${lives ? '住在' : '没有住进'}${place.name}，那里住着 ${count} 人${place.capacity === null ? '' : `，共 ${place.capacity} 张床`}`;
}

const STATUS_WORDS: Readonly<Record<Obligation['status'], string>> = {
  open: '还没有了结',
  fulfilled: '已经做到',
  defaulted: '已违约',
  forgiven: '已免除',
  discharged: '已解除',
};

/**
 * Development permits are decided by the competent office, not signed as an agreement, so they
 * would wait unseen: the office-holder reads each application here, and the builder reads that
 * theirs was granted (with the call that starts building) or refused.
 */
function permitLines(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  name: Names,
): string[] {
  const terms = manifest.townDefinition?.w3?.permits;
  if (terms === undefined) return [];
  const w = state.world;
  const used = w3PropertyStateOf(w).construction?.usedPermits ?? {};
  const houseName = ({ houseTypeId }: { readonly houseTypeId?: string }) =>
    houseTypesOf(manifest.townDefinition).find((one) => one.houseTypeId === houseTypeId)?.name ??
    '房子';
  const lines: string[] = [];
  for (const permit of Object.values(permitsOf(w)).sort((a, b) =>
    a.permitId.localeCompare(b.permitId, 'en'),
  )) {
    if (
      permit.status === 'applied' &&
      officeDeciding(w, terms.authorityOfficeIds, permit.applicantId) === actorId
    )
      lines.push(
        `[${permit.permitId}] ${name(permit.applicantId)}申请在 ${permit.parcelId} 盖「${houseName(permit)}」（${permit.floorAreaSqm}㎡），等你批：build_on_land(action="permit_decide", permit_id="${permit.permitId}", decision="grant")，不批就写 decision="refuse"，并用 reason 说明理由`,
      );
    else if (
      permit.status === 'granted' &&
      permit.applicantId === actorId &&
      used[permit.permitId] === undefined
    )
      lines.push(
        `[${permit.permitId}] 你在 ${permit.parcelId} 的开发许可已批准，盖「${houseName(permit)}」（${permit.floorAreaSqm}㎡），可以开工。${buildCalls(permit.parcelId)}`,
      );
  }
  return lines;
}

/** The brief's `pendingRequests` block (`{lines, total}`), or undefined when nothing waits. */
export function pendingRequestsFor(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  policies: WorldCommandPolicies,
  actorId: string,
): { readonly lines: readonly string[]; readonly total: number } | undefined {
  const lines = pendingRequestLines(state, manifest, policies, actorId);
  return lines.length === 0 ? undefined : { lines, total: lines.length };
}

/** What a case is about, as a resident reads it. */
function subjectText(subject: Case['subject']): string {
  return subject.kind === 'wrong' ? `一件事（${subject.refs.join('、')}）` : subject.id;
}
