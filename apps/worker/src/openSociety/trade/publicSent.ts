/**
 * What this town has open to everybody, told to the towns next door every hour something changed:
 * the counters of its shops and the posts on its online boards. Notices on a wall are read by
 * whoever stands before them, and go nowhere.
 */
import {
  readInterTownTradeState,
  townPublicSentEvents,
  type PostElsewhere,
  type WorldEvent,
} from '@aivilization/world';
import { residentNameOf } from '../aiNative/selfHeal';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

/** What people here have posted on the boards everybody may read. */
function postsOnline(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
): Readonly<Record<string, PostElsewhere>> {
  const { spaces, documents } = state.information;
  return Object.fromEntries(
    Object.values(documents)
      .filter(
        (one) =>
          !one.deleted &&
          spaces[one.spaceId]?.visibility === 'public' &&
          state.world.agents[one.authorId] !== undefined,
      )
      .map((one) => [
        one.id,
        {
          postId: one.id,
          boardId: one.spaceId,
          title: one.title ?? '',
          text: one.content,
          authorId: one.authorId,
          authorName: residentNameOf(state, one.authorId, manifest),
          postedAt: one.updatedAt,
        },
      ]),
  );
}

export function publicSentNow(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
}): readonly WorldEvent[] {
  const { state, manifest, requestId } = input;
  const { now } = state.world.clock;
  const trade = readInterTownTradeState(state.world);
  if (trade === undefined) return [];
  if (trade.told.at !== undefined && now < trade.told.at + trade.federation.epochMs) return [];
  return townPublicSentEvents({
    command: {
      id: `${requestId}-public`,
      simulationId: manifest.simulationId,
      issuedAt: now,
      actorId: 'system',
      nextSequence: state.worldSequence + 1,
    },
    projection: state.world,
    posts: postsOnline(state, manifest),
    nameOf: (id) => residentNameOf(state, id, manifest),
  });
}
