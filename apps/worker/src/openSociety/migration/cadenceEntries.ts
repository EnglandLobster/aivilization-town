/**
 * W5 block Ⅱ's cadence entries (RFC W5 §6 节拍): the daily gazette. At the definition's publish
 * minute each civilization day, the town builds its gazette from what it has already published
 * (`gazetteValues.ts`) and sends one `gazette.issue` envelope to every neighbour, in one fact. A
 * time advance that crosses several publish instants publishes once, for the day it ends in, at the
 * instant it ends; a day already published is never published again.
 */
import { civDayOf, readCivMigration, townGazettePublishedEvent } from '@aivilization/world';
import type { WorldEvent } from '@aivilization/world';
import { applyOpenSocietyEffects } from '../state';
import { dealsOrderedNow } from '../trade/deals';
import { ordersLeavingNow } from '../trade/orderNextDoor';
import { publicSentNow } from '../trade/publicSent';
import { townMailDueNow } from './mail';
import type { DomainCadenceEntry, DomainCadenceInput } from '../cadences/registry';
import { publishedGazetteValues, publishedOpenings } from './gazetteValues';

export const MIGRATION_CADENCE_ENTRIES: readonly DomainCadenceEntry[] = [
  {
    id: 'town-gazette-publish',
    domain: 'migration',
    feature: 'town-gazette-v1',
    period: 'day',
    atMinute: 0,
    description: "Publish today's gazette from public statistics and send it to every neighbour.",
    implemented: true,
  },
];

export function advanceMigrationCadences(input: DomainCadenceInput): readonly WorldEvent[] {
  const gazette = gazetteDue(input);
  const { manifest, requestId, policies } = input;
  const state =
    gazette.length === 0
      ? input.state
      : applyOpenSocietyEffects(input.state, { worldEvents: gazette });
  const mail = townMailDueNow({ state, manifest, requestId, policies: policies() });
  const posted = mail.length === 0 ? state : applyOpenSocietyEffects(state, { worldEvents: mail });
  const orders = dealsOrderedNow({ state: posted, manifest, requestId });
  const ordered =
    orders.length === 0 ? posted : applyOpenSocietyEffects(posted, { worldEvents: orders });
  const leaving = ordersLeavingNow({ state: ordered, manifest, requestId });
  return [
    ...gazette,
    ...mail,
    ...orders,
    ...leaving.events,
    ...publicSentNow({ state: leaving.state, manifest, requestId }),
  ];
}

function gazetteDue(input: DomainCadenceInput): readonly WorldEvent[] {
  const slice = readCivMigration(input.state.world);
  const federation = slice?.federation;
  const clause = input.manifest.townDefinition?.civ?.migration?.gazette;
  if (federation === undefined || slice?.enabled?.gazette !== true || clause === undefined)
    return [];
  const day = civDayOf(federation, input.now);
  const minuteMs = federation.dayLengthMs / 1440;
  const publishAt =
    federation.startsAt + day * federation.dayLengthMs + clause.publishMinute * minuteMs;
  // Once per day: at the first step that reaches the publish instant (`townGazettePublishedEvent`
  // returns nothing for a day already published).
  if (publishAt > input.now || slice.gazettes.published[String(day)] !== undefined) return [];
  const event = townGazettePublishedEvent({
    projection: input.state.world,
    federation,
    simulationId: input.manifest.simulationId,
    requestId: `${input.requestId}-gazette`,
    nextSequence: input.state.worldSequence + 1,
    published: publishedGazetteValues({
      state: input.state,
      definition: input.manifest.townDefinition,
    }),
    openings: publishedOpenings(input.state.world),
  });
  return event === undefined ? [] : [event];
}
