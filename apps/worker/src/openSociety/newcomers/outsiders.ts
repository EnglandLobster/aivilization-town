/**
 * Somebody outside hears of the town and is asked once whether they move here
 * (`outside-candidates-v1`). They read what the town has now, nothing more: who hires and for how
 * much, whose home has room, what things have cost. The answer is theirs; coming makes them a
 * resident like any other, in one commit.
 */
import type { OutsideCandidate } from '@aivilization/society';
import { movedInPayload, outsidersToAsk, type OutsiderAnsweredPayload } from '@aivilization/world';
import { createEventEnvelope } from '@aivilization/sim-core';
import { placeNameOf, residentNameOf } from '../aiNative/selfHeal';
import { livingCostLine } from '../marketFacts';
import { resolveOutsideWorldNodeConfig } from '../outsideNode';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { yuanText } from '../units/humanUnits';
import { homesWithRoom, openPositions } from './townOpenings';

type Town = { readonly state: OpenSocietyState; readonly manifest: OpenSocietyManifest };

/** Today's people outside who have not answered yet; none in a town without an outside. */
export function outsidersToday({ state, manifest }: Town): readonly OutsideCandidate[] {
  const terms = manifest.townDefinition?.w3?.outsideCandidates;
  if (terms === undefined || resolveOutsideWorldNodeConfig(manifest).outsideScale <= 0) return [];
  return outsidersToAsk(
    state.world,
    terms,
    () => new Set(Object.keys(state.residents).map((id) => residentNameOf(state, id, manifest))),
  );
}

const listed = (title: string, rows: readonly string[], none: string): string =>
  rows.length === 0
    ? `${title}：${none}`
    : `${title}：\n${rows.map((row) => `- ${row}`).join('\n')}`;

/** What somebody outside can know of the town now, in plain words. */
export function outsiderBrief(town: Town, candidate: OutsideCandidate): string {
  const { state, manifest } = town;
  const { world } = state;
  const name = (id: string) => residentNameOf(state, id, manifest);
  const at = (placeId: string | undefined) =>
    placeId === undefined ? '' : `，在${placeNameOf(state, placeId)}`;
  const jobs = openPositions(world).map((job) =>
    job.ownerId === undefined
      ? `公家岗位「${job.name}」空 ${job.open} 个，${job.forHours} 小时 ${yuanText(job.wageCents)}${at(job.placeId)}${job.asks === undefined ? '' : `，${job.asks}`}`
      : `「${job.name}」招 ${job.open} 人，一天 ${yuanText(job.wageCents)}${at(job.placeId)}，找老板${name(job.ownerId)}`,
  );
  const homes = homesWithRoom(world, manifest.townDefinition).map(
    (home) =>
      `${placeNameOf(state, home.placeId)}还能住 ${home.beds} 人，房主${home.holderIds.map(name).join('、')}，${
        home.lastMonthlyRentCents === undefined
          ? '没有房租记录，租金和房主谈'
          : `这里最近一份房租是一个月 ${yuanText(home.lastMonthlyRentCents)}`
      }`,
  );
  const offers = Object.values(world.residentCommerce?.offers ?? {}).filter(
    (offer) => offer.active && (offer.shelf ?? 0) > 0,
  );
  const inns = Object.values(world.enterprises)
    .filter(
      (firm) =>
        firm.status === 'active' &&
        firm.placeId !== undefined &&
        world.locations[firm.placeId]?.kind === 'residence',
    )
    .flatMap((firm) =>
      offers
        .filter((offer) => offer.sellerAccount?.id === firm.enterpriseId)
        .map((offer) => `「${firm.name}」${offer.commodity} ${yuanText(offer.unitPrice)}`),
    );
  const living = livingCostLine(state, manifest);
  return [
    `你叫${candidate.displayName}，${Math.floor(candidate.ageDays / 365)} 岁，干的是${candidate.occupation}，有积蓄 ${yuanText(candidate.savings)}。你现在住在外地，听说了一个镇子，镇上有 ${Object.keys(world.agents).length} 个人。`,
    '搬过去的话，你带着积蓄到镇口，在那里还没有住处，也没有工作；以后要走也可以走。',
    listed('镇上现在招人的', jobs, '没有'),
    listed('镇上现在有空的住处', homes, '没有'),
    ...(inns.length === 0 ? [] : [listed('旅馆', inns, '没有')]),
    ...(living === undefined ? [] : [living]),
  ].join('\n');
}

/** Their answer as one commit's effects: heard, and when they come, here. */
export function outsiderAnswerEffects(
  { state, manifest }: Town,
  input: {
    readonly candidate: OutsideCandidate;
    readonly come: boolean;
    readonly requestId: string;
  },
): OpenSocietyEffects {
  const { candidate, requestId } = input;
  const terms = manifest.townDefinition!.w3!.outsideCandidates!;
  const at = state.world.clock.now;
  const envelope = { simulationId: manifest.simulationId, occurredAt: at, commandId: requestId };
  const answered: OutsiderAnsweredPayload = { candidateId: candidate.id, came: input.come, at };
  const heard = createEventEnvelope({
    ...envelope,
    id: `${requestId}:answered`,
    type: 'OutsiderAnswered' as const,
    sequence: state.worldSequence + 1,
    payload: answered,
  });
  if (!input.come) return { worldEvents: [heard] };
  const movedIn = createEventEnvelope({
    ...envelope,
    id: `${requestId}:moved-in`,
    type: 'ResidentMovedIn' as const,
    sequence: state.worldSequence + 2,
    payload: movedInPayload(
      state.world,
      terms,
      candidate,
      requestId,
      manifest.townDefinition?.gen2?.proficiency?.openingHours,
    ),
  });
  return {
    worldEvents: [heard, movedIn],
    arrivals: [
      {
        id: candidate.id,
        displayName: candidate.displayName,
        background: `从外地搬来的，干过${candidate.occupation}`,
      },
    ],
    residents: [
      {
        actorId: candidate.id,
        lastTurnOrdinal: 0,
        nextWakeAt: at,
        wakeReason: 'moved-in',
        unreadMessageIds: [],
      },
    ],
    experiences: [
      {
        id: `experience-moved-in-${candidate.id}`,
        ownerId: candidate.id,
        at,
        kind: 'observation',
        summary: `我从外地搬来这个镇，刚到${placeNameOf(state, terms.arrivalPlaceId)}，带着积蓄 ${yuanText(candidate.savings)}。在镇上还没有住处，也没有工作，谁也不认识。`,
        sourceIds: [requestId],
        people: [],
        provenance: 'firsthand',
      },
    ],
  };
}
