/**
 * The ten W3 cross-context ports (integration point, RFC W3 §7 W3.2).
 *
 * The three W3 blocks must not answer another context's question themselves:
 * - what is a custody account's balance (`authority`/`economy`)?
 * - what is a judicial auction's current ask or sale (`authority`)?
 * - what is an insolvency procedure's state and is individual recovery suspended (`credit`)?
 * - who is the registered holder of a claim (`credit`)?
 * - which constitution components are current and may be amended (`governance`)?
 * - does a change pass the higher law (`governance`)?
 * - what is the land fund's balance and account (`economy`/`premises`)?
 * - is this property held by a party and free of liens (`premises`)?
 * - which district is this place in and how far are two places (`world` spatial)?
 * - can this composite specification execute under the current law (`knowledge`/`materials`)?
 *
 * The interfaces are frozen here; `w3PortBindings.ts` composes each block's real binding over
 * committed state.
 */
import type { JudicialAuctionReading } from '@aivilization/authority';
import type { InsolvencyProcedureRecord, InsolvencyStatus } from '@aivilization/credit';
import type { ConstitutionComponentKind } from '@aivilization/governance';
import type { CompositeInventionSpec } from '@aivilization/knowledge';
import type { PropertyRecord } from '@aivilization/premises';

export type CustodyReadRequest = { readonly custodyId: string };

export type CustodyPort = {
  exists(custodyId: string): boolean;
  balanceOf(request: CustodyReadRequest): number;
  /** True while the account is part of the domestic money supply (always in v1). */
  inMoneySupply(custodyId: string): boolean;
};

export type JudicialAuctionPort = {
  readingFor(auctionId: string): JudicialAuctionReading | undefined;
};

export type InsolvencyStateRequest = {
  readonly caseId: string;
};

export type InsolvencyPort = {
  recordFor(request: InsolvencyStateRequest): InsolvencyProcedureRecord | undefined;
  statusOf(caseId: string): InsolvencyStatus | undefined;
  /** True while every individual recovery against the debtor is suspended. */
  isIndividualRecoverySuspended(caseId: string): boolean;
};

export type RightsHolderPort = {
  holderOf(claimId: string): string | undefined;
};

export type ConstitutionRuleRequest = {
  readonly componentKind: ConstitutionComponentKind;
};

export type ConstitutionPort = {
  currentComponentIds(): readonly string[];
  isComponentKindAllowed(request: ConstitutionRuleRequest): boolean;
};

export type HigherLawCheck = {
  readonly ruleId: string;
  readonly stage: 'promulgation' | 'execution';
};

export type HigherLawCheckRequest = {
  /** The change as a plain object; the port checks it, it does not execute it. */
  readonly change: Readonly<Record<string, unknown>>;
  readonly stage: 'promulgation' | 'execution';
};

export type HigherLawPort = {
  /** The first failing rule, or undefined when the change passes every rule. */
  firstViolation(request: HigherLawCheckRequest): HigherLawCheck | undefined;
};

export type LandFundPort = {
  accountId(): string;
  balanceOf(): number;
  /** True when the account may only be spent on the definition's listed purposes. */
  isDedicated(): boolean;
};

export type PropertyReadRequest = {
  readonly propertyId: string;
};

export type PropertyPort = {
  recordFor(request: PropertyReadRequest): PropertyRecord | undefined;
  /** A property with any lien cannot be transferred; the holder is the recorded holder. */
  isTransferable(propertyId: string): boolean;
  holderOf(propertyId: string): string | undefined;
};

export type DistrictOfPlaceRequest = {
  readonly placeId: string;
};

export type DistrictDistanceRequest = {
  readonly fromLocationId: string;
  readonly toLocationId: string;
};

export type DistrictMapPort = {
  districtOfPlace(request: DistrictOfPlaceRequest): string | undefined;
  /** The committed distance in metres, or undefined when no route is known. */
  distanceM(request: DistrictDistanceRequest): number | undefined;
};

export type CompositeExecutabilityRequest = {
  readonly specification: CompositeInventionSpec;
};

export type CompositeExecutability = {
  readonly executable: boolean;
  /** A stable rule id when it is not executable. */
  readonly ruleId?: 'T1' | 'T2' | 'T11' | 'T12';
};

export type CompositeExecutabilityPort = {
  check(request: CompositeExecutabilityRequest): CompositeExecutability;
};

export type W3Ports = {
  readonly custody: CustodyPort;
  readonly auction: JudicialAuctionPort;
  readonly insolvency: InsolvencyPort;
  readonly rightsHolder: RightsHolderPort;
  readonly constitution: ConstitutionPort;
  readonly higherLaw: HigherLawPort;
  readonly landFund: LandFundPort;
  readonly property: PropertyPort;
  readonly districts: DistrictMapPort;
  readonly composite: CompositeExecutabilityPort;
};
