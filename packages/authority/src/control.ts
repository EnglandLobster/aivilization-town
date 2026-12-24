import type { PrincipalControl, ResourcePrincipal } from './principal';
export type ResourceControlPolicy = {
  readonly version: 'resource-control-v1';
  readonly maxOfferHorizonMs: number;
  readonly maxTermsChars: number;
};
export type Controller = { readonly kind: 'resident' | 'collective'; readonly id: string };
export type ControlOffer = {
  readonly target: Controller;
  readonly expiresAt: number;
  readonly terms: string;
  readonly offeredBy: string;
  readonly offeredAt: number;
  readonly decisionId?: string;
};
export type ResourceControl = {
  readonly policyVersion: ResourceControlPolicy['version'];
  readonly controller: Controller;
  readonly version: number;
  readonly at: number;
  readonly changedBy: string;
  readonly decisionId?: string;
  readonly offer?: ControlOffer;
};
export type ControlledResource = {
  readonly ownerId: string;
  readonly control?: ResourceControl | PrincipalControl;
};
export const sameController = (a: ResourcePrincipal, b: ResourcePrincipal) =>
  a.kind === b.kind && a.id === b.id;
export function effectiveController(r: ControlledResource): ResourcePrincipal {
  return r.control?.controller ?? { kind: 'resident', id: r.ownerId };
}
export const personallyControls = (r: ControlledResource, actor: string) =>
  sameController(effectiveController(r), { kind: 'resident', id: actor });
