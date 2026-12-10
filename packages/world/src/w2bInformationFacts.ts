/**
 * Fact-only appliers for the W2b information-side events.
 *
 * The information families (contacts, introductions, place notices and encounter recall) are folded
 * by the worker, not by the world projection. Their committed events still enter the world journal,
 * so replay must recognise them: this family validates the ordinary data shape and returns the
 * projection unchanged. Without it a journal carrying `ContactAdded` would be an unhandled world
 * event (RFC W2b §4 D2).
 *
 * `world` may not import `@aivilization/information` (RFC W2b §3), so the checks are structural
 * here and the aggregate's own validators run in the worker fold.
 */
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export function applyW2bInformationFactEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  switch (event.type) {
    case 'ContactAdded': {
      const payload = event.payload;
      if (
        !isName(payload.ownerId) ||
        !isName(payload.contactId) ||
        payload.ownerId === payload.contactId
      )
        throw new Error('w2b-contact-added:identity');
      if (!isName(payload.source) || !isName(payload.sourceFactId))
        throw new Error('w2b-contact-added:source');
      if (!isTime(payload.addedAt)) throw new Error('w2b-contact-added:at');
      return projection;
    }
    case 'ContactRemoved': {
      const payload = event.payload;
      if (!isName(payload.ownerId) || !isName(payload.contactId) || !isTime(payload.at))
        throw new Error('w2b-contact-removed:shape');
      return projection;
    }
    case 'IntroductionProposed': {
      const payload = event.payload;
      if (!isName(payload.introductionId) || !isName(payload.introducerId))
        throw new Error('w2b-introduction-proposed:identity');
      if (payload.partyIds.length !== 2 || !payload.partyIds.every(isName))
        throw new Error('w2b-introduction-proposed:parties');
      if (payload.partyIds.includes(payload.introducerId))
        throw new Error('w2b-introduction-proposed:introducer-is-party');
      if (payload.factRefs.length === 0) throw new Error('w2b-introduction-proposed:facts');
      if (!isTime(payload.proposedAt)) throw new Error('w2b-introduction-proposed:at');
      return projection;
    }
    case 'IntroductionAccepted': {
      if (!isName(event.payload.introductionId) || !isTime(event.payload.at))
        throw new Error('w2b-introduction-accepted:shape');
      return projection;
    }
    case 'PlaceNoticePosted': {
      const payload = event.payload;
      if (!isName(payload.noticeId) || !isName(payload.placeId) || !isName(payload.authorId))
        throw new Error('w2b-place-notice:identity');
      if (!isTime(payload.postedAt) || !isTime(payload.expiresAt))
        throw new Error('w2b-place-notice:time');
      if (payload.expiresAt <= payload.postedAt) throw new Error('w2b-place-notice:expiry');
      if (payload.body.trim() === '') throw new Error('w2b-place-notice:body');
      return projection;
    }
    case 'PlaceNoticeWithdrawn': {
      const payload = event.payload;
      if (!isName(payload.noticeId) || !isName(payload.withdrawnBy) || !isTime(payload.at))
        throw new Error('w2b-place-notice-withdrawn:shape');
      return projection;
    }
    case 'EncounterRecorded': {
      const payload = event.payload;
      if (!isName(payload.residentId) || !isName(payload.otherId) || !isName(payload.placeId))
        throw new Error('w2b-encounter:identity');
      if (payload.residentId === payload.otherId) throw new Error('w2b-encounter:self');
      if (!isTime(payload.at)) throw new Error('w2b-encounter:at');
      return projection;
    }
    default:
      return undefined;
  }
}

registerWorldEventApplier(applyW2bInformationFactEvent);
