/**
 * `encounter-recall-v1` for `county-town-2024-v2b`: a resident's own context shows at most five
 * encounter fragments, each only a count and the last date.
 */
export type EncounterRecallClauseShape = {
  readonly feature: 'encounter-recall-v1';
  readonly version: 'encounter-recall-v1';
  readonly maxFragments: number;
};

export const ENCOUNTER_RECALL_CLAUSE: EncounterRecallClauseShape = {
  feature: 'encounter-recall-v1',
  version: 'encounter-recall-v1',
  maxFragments: 5,
};
