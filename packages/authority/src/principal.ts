import { type PrincipalOperationRequest } from './principalOperation';
/** A resource responsibility subject, never a substitute for a human body or an inferred legal status. */
export type ResourcePrincipal = {
  readonly kind: 'resident' | 'collective' | 'enterprise' | 'public';
  readonly id: string;
};
export const RESOURCE_PRINCIPAL_POLICY = {
  version: 'resource-principals-v2',
  maxOfferHorizonMs: 30 * 86400000,
  maxTermsChars: 2000,
} as const;
export type PrincipalControlCommand =
  | {
      readonly type: 'offer';
      readonly target: ResourcePrincipal;
      readonly expiresAt: number;
      readonly terms: string;
    }
  | { readonly type: 'accept' | 'cancel' }
  /** Only by settlement of an estate: control passes to the heir without an offer. */
  | { readonly type: 'inherit'; readonly target: ResourcePrincipal };
/** The application's grant must describe this whole operation, not a reusable "is manager" boolean. */
export type PrincipalControlRequest = {
  readonly resourceKind: string;
  readonly resourceId: string;
  readonly resourceRevision: number;
  readonly controlVersion: number;
  readonly command: PrincipalControlCommand;
};
export type PrincipalAuthoritySource =
  | { readonly kind: 'personal' }
  | { readonly kind: 'collective'; readonly decisionId: string; readonly charterVersion: number }
  | {
      readonly kind: 'enterprise';
      readonly managementVersion: number;
      readonly managementDecisionId: string | null;
    }
  | { readonly kind: 'public'; readonly proposalId: string; readonly procedureRevision: number }
  | EstateSettlementSource;
/**
 * resident-vitality-v1: what a dead resident controlled (or an enterprise they wholly owned that
 * closes with their estate) passes at the settlement of their estate, executed by the system.
 */
export const ESTATE_SETTLEMENT_SOURCE_VERSION = 'resident-vitality-v1' as const;
export type EstateSettlementSource = {
  readonly kind: 'estate';
  readonly policyVersion: typeof ESTATE_SETTLEMENT_SOURCE_VERSION;
  readonly residentId: string;
  readonly populationEventId: string;
  readonly settledAt: number;
};
export type PrincipalRequest = PrincipalControlRequest | PrincipalOperationRequest;
export type PrincipalAuthorization<R extends PrincipalRequest = PrincipalControlRequest> = {
  readonly actorId: string;
  readonly principal: ResourcePrincipal;
  readonly request: R;
  readonly source: PrincipalAuthoritySource;
};
export type PrincipalControlOffer = {
  readonly target: ResourcePrincipal;
  readonly expiresAt: number;
  readonly terms: string;
  readonly offeredAt: number;
  readonly authorization: PrincipalAuthorization;
};
export type PrincipalControl = {
  readonly policyVersion: typeof RESOURCE_PRINCIPAL_POLICY.version;
  readonly controller: ResourcePrincipal;
  readonly version: number;
  readonly at: number;
  readonly authorization: PrincipalAuthorization<PrincipalRequest>;
  readonly offer?: PrincipalControlOffer;
};
