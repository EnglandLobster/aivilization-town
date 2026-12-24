import { type ObservationSector } from './sectors';

/** The activity stages a body produces (observer's closed set). */
export const OBSERVATION_ACTIVITY_STAGES = [
  'idle',
  'leaving',
  'walking',
  'waiting-transit',
  'riding',
  'arrived',
  'fetching',
  'working',
  'sleeping',
  'studying',
  'eating',
  'trading',
  'delivering',
  'producing',
] as const;
export type ObservationActivityStage = (typeof OBSERVATION_ACTIVITY_STAGES)[number];

export type ObservationParty = {
  readonly sector: ObservationSector;
  readonly id?: string;
};
