import type { FeatureOperation } from '../featureCommandTool';

export const RENQING_FEATURE_OPERATION_KEYS = {
  'activity.plan': 'renqing-customs-v1',
  'activity.invite': 'renqing-customs-v1',
  'activity.respond': 'renqing-customs-v1',
  'activity.hold': 'renqing-customs-v1',
  'activity.cancel': 'renqing-customs-v1',
  'ledger.read': 'renqing-customs-v1',
} as const;
export type RenqingFeatureOperation = keyof typeof RENQING_FEATURE_OPERATION_KEYS;

export function isRenqingFeatureOperation(name: string): name is RenqingFeatureOperation {
  return Object.hasOwn(RENQING_FEATURE_OPERATION_KEYS, name);
}

export const RENQING_FEATURE_OPERATIONS: readonly FeatureOperation[] = [
  {
    name: 'activity.plan',
    feature: 'renqing-customs-v1',
    description:
      'Plan a neutral activity (a banquet on a life occasion, a gathering, a market day, a game): who hosts, the kind, where and when, public or invited. Its costs are the agreements, service orders and transfers that link to its id.',
    payload:
      '{"kind": text, "title"?: text, "placeId"?: text, "startAt"?: time, "endAt"?: time, "visibility"?: "public"|"invited", "occasionId"?: text, "note"?: text}',
  },
  {
    name: 'activity.invite',
    feature: 'renqing-customs-v1',
    description:
      'As the host of a planned activity, invite guests you choose; each guest answers for themselves.',
    payload: '{"activityId": text, "guestIds": [text], "note"?: text}',
  },
  {
    name: 'activity.respond',
    feature: 'renqing-customs-v1',
    description: 'Answer an activity invitation addressed to you: attend or decline.',
    payload: '{"invitationId": text, "attend": boolean}',
  },
  {
    name: 'activity.hold',
    feature: 'renqing-customs-v1',
    description: 'As the host, mark a planned activity as held once its time has arrived.',
    payload: '{"activityId": text}',
  },
  {
    name: 'activity.cancel',
    feature: 'renqing-customs-v1',
    description: 'As the host, cancel a planned activity before it is held.',
    payload: '{"activityId": text}',
  },
  {
    name: 'ledger.read',
    feature: 'renqing-customs-v1',
    description:
      'Read your own generic ledger: every committed money movement (accounting transactions) and goods transfer touching your account or owned firms, with counterparty, purpose label, note, ref and source fact. Filter by query (party ID or purpose code) or purpose; totals by purpose.',
    payload: '{"query"?: text, "withPartyId"?: text, "purpose"?: text, "limit"?: integer}',
  },
];
