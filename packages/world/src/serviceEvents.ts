/** What is let: a right to use a place, given and run out. Events carry the full record. */
import type { ServiceUseRightGrant } from '@aivilization/services';

export const SERVICE_EVENT_TYPES = ['ServiceUseRightGranted', 'ServiceUseRightExpired'] as const;

export type ServiceEventPayloadByType = {
  readonly ServiceUseRightGranted: { readonly grant: ServiceUseRightGrant };
  readonly ServiceUseRightExpired: { readonly grantId: string; readonly at: number };
};
