/** What is let: a right to use a place, given and run out. Events carry the full record. */
import type { ServiceUseRightGrant } from '@aivilization/services';

export type ServiceEventPayloadByType = {
  readonly ServiceUseRightGranted: { readonly grant: ServiceUseRightGrant };
  /** Somebody else has the use of it from now on, on the same terms. */
  readonly ServiceUseRightPassed: {
    readonly grantId: string;
    readonly toId: string;
    readonly at: number;
  };
  readonly ServiceUseRightExpired: { readonly grantId: string; readonly at: number };
};
