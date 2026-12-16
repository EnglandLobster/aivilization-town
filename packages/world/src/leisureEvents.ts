import type { Gathering } from '@aivilization/society';

export type GatheringEventPayload = {
  readonly gathering: Gathering;
};

export const LEISURE_EVENT_TYPES = [
  'GatheringOpened',
  'GatheringCancelled',
  'GatheringJoined',
  'GatheringLeft',
  'GatheringPlayed',
  'GatheringLinked',
] as const;

export type LeisureEventType = (typeof LEISURE_EVENT_TYPES)[number];

export type LeisureEventPayloadByType = {
  readonly GatheringOpened: GatheringEventPayload;
  readonly GatheringCancelled: GatheringEventPayload;
  readonly GatheringJoined: GatheringEventPayload;
  readonly GatheringLeft: GatheringEventPayload;
  readonly GatheringPlayed: GatheringEventPayload;
  readonly GatheringLinked: GatheringEventPayload;
};
