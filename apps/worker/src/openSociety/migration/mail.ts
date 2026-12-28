/**
 * Mail about people reaching this town (`people.*` envelopes). Whoever it is for lives here, or
 * has moved on, and then it is sent after them. Money for a debt here settles it at once, the way
 * they would settle it themselves.
 */
import { firmReservesOnExit } from '../enterprise/firmDues';
import {
  canonicalJsonDigest,
  refusalCodeOf,
  reasonOfError,
  refusal,
  type CivEnvelope,
} from '@aivilization/sim-core';
import type { ResidentDeathCause, TownMailKind, TownMailPayload } from '@aivilization/society';
import {
  civNeighbours,
  heirsOfTitles,
  livesInTown,
  readCivMigration,
  townDepartureEvents,
  townMailCameEvent,
  townMailDue,
  townMailSentEvent,
  type TownMailContext,
  type WorldCommandPolicies,
  type WorldEvent,
} from '@aivilization/world';
import { ToolRefusal } from '../arguments';
import { performAgreedAct } from '../agreements/actPort';
import { agreementRulesOf } from '../agreements/agreementPolicy';
import { executeAgreementTool } from '../agreements/agreementTools';
import { explainRefusal } from '../aiNative/refusals';
import { dayLengthOfState } from '../aiNative/selfHeal';
import {
  mergeStepEffects,
  performObligation,
  withSecurityReleases,
} from '../agreements/settlement';
import { effectsOfDeaths, succeededBy } from '../deaths';
import { effectsOfGoing, successionOf } from '../gone';
import { activePartnershipsOf } from '../household/householdRegistry';
import { deliveredMessages } from '../informationTools';
import { applyOpenSocietyEffects } from '../state';
import { townDefinitionOf } from '../townDefinition';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { affairsHereOf, isSignedThere, paidByOf, peopleKnownEffects } from './people';

type Input = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly envelope: CivEnvelope;
};

/** Whether they have their home here and were only out for a while. */
const wasHere = (state: OpenSocietyState, id: string) =>
  state.residents[id] !== undefined && state.residents[id].gone === undefined;

export function receiveTownMail(
  input: Input,
): { readonly refused: string } | { readonly effects: OpenSocietyEffects } {
  const { state, manifest, envelope } = input;
  const slice = readCivMigration(state.world);
  const federation = slice?.federation;
  if (federation === undefined || slice?.enabled?.migration !== true)
    return { refused: 'feature-not-enabled' };
  const requestId = `civ-envelope:${envelope.envelopeId}`;
  let running = state;
  let effects: OpenSocietyEffects = {};
  const add = (step: OpenSocietyEffects) => {
    effects = mergeStepEffects(effects, step);
    running = applyOpenSocietyEffects(running, step);
  };
  const context = (): TownMailContext => ({
    projection: running.world,
    federation,
    simulationId: manifest.simulationId,
    requestId,
    nextSequence: running.worldSequence + 1,
  });
  try {
    add({ worldEvents: [townMailCameEvent({ ...context(), envelope })] });
  } catch (error) {
    return { refused: refusalCodeOf(reasonOfError(error)) };
  }
  const kind = envelope.kind as TownMailKind;
  const { personId } = envelope.payload as { readonly personId: string };
  const movedTo = livesInTown(state.world, personId);
  const heardAlready =
    kind === 'people.gone' && state.residents[personId]?.gone?.cause !== 'lives-elsewhere';
  if (state.world.agents[personId] === undefined || (heardAlready && !wasHere(state, personId)))
    return { effects };
  // Money that came for them follows by itself, like any money of theirs here (`townMailDue`).
  if (
    movedTo !== undefined &&
    (kind === 'people.letter' || kind === 'people.affairs' || kind === 'people.answered')
  ) {
    add({
      worldEvents: [
        townMailSentEvent({
          ...context(),
          kind,
          toTown: movedTo,
          payload: envelope.payload as TownMailPayload[typeof kind],
        }),
      ],
    });
    return { effects };
  }
  switch (kind) {
    case 'people.money':
      add(settleWith(input, running, requestId));
      break;
    case 'people.letter': {
      const { sender, messageId, content } = envelope.payload as TownMailPayload['people.letter'];
      add(peopleKnownEffects(context(), [sender], federation.townId));
      const letter = deliveredMessages(running, manifest, [
        {
          id: messageId,
          senderId: sender.id,
          recipientId: personId,
          content,
          sentAt: running.world.clock.now,
        },
      ]);
      // Written here to somebody who was out, and sent after them back home: it is in the books
      // since it was sent, and only now theirs to read.
      const written = running.information.messages[messageId] !== undefined;
      add(written ? { residents: letter.residents ?? [] } : letter);
      break;
    }
    case 'people.affairs': {
      const { affairs } = envelope.payload as TownMailPayload['people.affairs'];
      const before = new Set(
        (slice.people?.affairs[personId]?.[envelope.fromTown] ?? []).map((one) => one.id),
      );
      // An offer, a claim against them, or a debt gone bad, is news worth waking for.
      const news = affairs.some(
        (one) =>
          (one.kind === 'offer' && one.mine !== true && !before.has(one.id)) ||
          (one.kind === 'case' && one.role === 'respondent' && !before.has(one.id)) ||
          (one.kind === 'debt' && one.anyPart === true && !before.has(one.id)),
      );
      const resident = running.residents[personId];
      const { now } = running.world.clock;
      if (news && resident !== undefined && resident.nextWakeAt > now)
        add({
          residents: [{ ...resident, nextWakeAt: now, wakeReason: 'affairs-elsewhere' }],
        });
      break;
    }
    case 'people.answer': {
      const answered = answeredFromElsewhere(input, running, requestId);
      if (!('refused' in answered)) add(answered.effects);
      const { ref, answer } = envelope.payload as TownMailPayload['people.answer'];
      const refused = 'refused' in answered;
      add({
        worldEvents: [
          townMailSentEvent({
            ...context(),
            kind: 'people.answered',
            toTown: movedTo ?? envelope.fromTown,
            payload: {
              personId,
              ref,
              answer,
              words: refused ? answered.refused : answered.words,
              ...(refused ? { refused } : {}),
            },
          }),
        ],
      });
      break;
    }
    case 'people.answered':
      break;
    case 'people.gone': {
      const { cause, heirs = [] } = envelope.payload as TownMailPayload['people.gone'];
      add(peopleKnownEffects(context(), heirs, federation.townId));
      const partnerships =
        running.households === undefined ? [] : activePartnershipsOf(running.households, personId);
      const livedElsewhere = wasHere(state, personId)
        ? undefined
        : { town: movedTo ?? envelope.fromTown, heirIds: heirs.map(({ id }) => id) };
      // The estate's own books take no envelope ID.
      const goneId = `gone-elsewhere:${canonicalJsonDigest(envelope.envelopeId).slice(0, 24)}`;
      // Where they lived tells the others; whoever wrote has heard.
      const tells =
        livedElsewhere === undefined
          ? civNeighbours(federation).filter((town) => town !== envelope.fromTown)
          : [];
      add(
        cause === 'left-town'
          ? leftFromElsewhere({
              ...input,
              state: running,
              requestId: goneId,
              personId,
              tells,
              livedElsewhere,
            })
          : effectsOfDeaths({
              state: running,
              manifest,
              definition: townDefinitionOf(manifest),
              requestId: goneId,
              exhaustionEnergyThreshold: 0,
              dead: [personId],
              elsewhere: {
                cause: cause as ResidentDeathCause,
                tells,
                ...(livedElsewhere === undefined ? {} : { livedElsewhere }),
              },
            }).effects,
      );
      add({
        householdEvents: partnerships.map((one) => ({
          type: 'HouseholdPartnershipEnded' as const,
          partnershipId: one.id,
          at: running.world.clock.now,
        })),
      });
    }
  }
  return { effects };
}

/** What somebody who lives elsewhere says to a deal here, done as if they said it here themselves. */
function answeredFromElsewhere(
  input: Input,
  state: OpenSocietyState,
  requestId: string,
): { readonly effects: OpenSocietyEffects; readonly words: string } | { readonly refused: string } {
  const { manifest, policies } = input;
  const { personId, ref, answer, dueAt } = input.envelope
    .payload as TownMailPayload['people.answer'];
  const definition = townDefinitionOf(manifest);
  const asked = state.agreements?.agreements[ref];
  try {
    if (answer === 'accept' && asked !== undefined && isSignedThere(asked))
      throw new ToolRefusal(
        refusal('affair:signed-there', {
          townId: readCivMigration(state.world)!.federation!.townId,
        }),
      );
    const { data, effects } = executeAgreementTool({
      state,
      manifest,
      definition,
      actorId: personId,
      requestId: `${requestId}:answer`,
      name:
        answer === 'withdraw'
          ? 'agreements.withdraw'
          : answer === 'accept' || answer === 'decline'
            ? 'agreements.respond'
            : 'obligations.release',
      args: { ref, answer, act: answer, ...(dueAt === undefined ? {} : { due: dueAt }) },
      ports: {
        policies,
        performAct: (act) => performAgreedAct({ ...act, manifest, definition, policies }),
      },
    });
    const { later = [], did } = (data ?? {}) as {
      readonly later?: readonly string[];
      readonly did?: string;
    };
    return { effects, words: [...(did === undefined ? [] : [did]), ...later].join('；') };
  } catch (error) {
    if (!(error instanceof ToolRefusal)) throw error;
    return { refused: explainRefusal(error.refused, dayLengthOfState(state)).message };
  }
}

/** Somebody left the county from another town: what they had here is closed, and the rest is theirs. */
function leftFromElsewhere(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly personId: string;
  readonly tells: readonly string[];
  readonly livedElsewhere:
    | { readonly town: string; readonly heirIds: readonly string[] }
    | undefined;
}): OpenSocietyEffects {
  const { state, manifest, requestId, personId, tells, livedElsewhere } = input;
  const succession =
    livedElsewhere === undefined
      ? successionOf(state, personId, [personId])
      : { householdSuccession: succeededBy(livedElsewhere.heirIds) };
  return effectsOfGoing({
    state,
    manifest,
    requestId,
    going: [
      {
        residentId: personId,
        cause: 'left-town',
        heirIds: heirsOfTitles({ projection: state.world, ...succession }).toIds,
        tells,
      },
    ],
    worldEvents: townDepartureEvents({
      firmReserves: firmReservesOnExit(state, personId),
      projection: state.world,
      simulationId: manifest.simulationId,
      requestId,
      nextSequence: state.worldSequence + 1,
      residentId: personId,
      ...succession,
      ...(livedElsewhere === undefined ? {} : { homeTown: livedElsewhere.town }),
    }),
  });
}

/** The debt here that money came for is paid now; what the bank takes daily stays in the purse. */
function settleWith(input: Input, state: OpenSocietyState, requestId: string): OpenSocietyEffects {
  const { affairId } = input.envelope.payload as TownMailPayload['people.money'];
  const owed = affairId === undefined ? undefined : state.agreements?.obligations[affairId];
  if (owed === undefined || (owed.status !== 'open' && owed.status !== 'defaulted')) return {};
  try {
    const { effects } = performObligation({
      state,
      manifest: input.manifest,
      obligation: owed,
      by: 'debtor',
      graceMs: agreementRulesOf(townDefinitionOf(input.manifest), input.policies).graceMs,
      requestId: `${requestId}:${owed.id}`,
      ports: {
        policies: input.policies,
        performAct: () => {
          throw new ToolRefusal('no-act-in-an-obligation');
        },
      },
    });
    return withSecurityReleases({ state, manifest: input.manifest, requestId, before: effects });
  } catch (error) {
    // Part of a judgment: the court takes what there is (`agreementCadence.ts`).
    if (error instanceof ToolRefusal) return {};
    throw error;
  }
}

/** What this town posts by itself at this instant. */
export function townMailDueNow(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly requestId: string;
}): readonly WorldEvent[] {
  const { state, manifest, policies, requestId } = input;
  const slice = readCivMigration(state.world);
  if (slice?.federation === undefined || slice.enabled?.migration !== true) return [];
  return townMailDue({
    projection: state.world,
    federation: slice.federation,
    simulationId: manifest.simulationId,
    requestId: `${requestId}-town-mail`,
    nextSequence: state.worldSequence + 1,
    affairsOf: (personId) => affairsHereOf({ state, manifest, policies }, personId),
    paidByOf: paidByOf({ state, manifest }),
  });
}
