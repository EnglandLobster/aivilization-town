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
 * The interfaces are frozen here with deterministic test doubles. Each block supplies its real
 * binding at the final merge; Wave 0 binds nothing. The doubles take only construction data and each
 * call's arguments: no clock, no randomness, no I/O.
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

/** Construction data for the deterministic doubles; every value is explicit. */
export type W3PortDoubleOptions = {
  readonly custodyBalances?: Readonly<Record<string, number>>;
  readonly auctions?: Readonly<Record<string, JudicialAuctionReading>>;
  readonly insolvencyRecords?: Readonly<Record<string, InsolvencyProcedureRecord>>;
  readonly suspendedCases?: readonly string[];
  readonly claimHolders?: Readonly<Record<string, string>>;
  readonly constitutionComponentIds?: readonly string[];
  readonly allowedComponentKinds?: readonly ConstitutionComponentKind[];
  readonly higherLawViolations?: Readonly<Record<string, HigherLawCheck>>;
  readonly landFundAccountId?: string;
  readonly landFundBalance?: number;
  readonly landFundDedicated?: boolean;
  readonly properties?: Readonly<Record<string, PropertyRecord>>;
  readonly untransferableProperties?: readonly string[];
  readonly placeDistricts?: Readonly<Record<string, string>>;
  readonly distances?: Readonly<Record<string, number>>;
  readonly nonExecutableSpecifications?: Readonly<Record<string, CompositeExecutability>>;
};

const key = (...parts: readonly string[]): string => parts.join('/');

/**
 * Deterministic doubles for the ten W3 ports. They answer only from construction data, so a seam
 * test can pin every branch without a clock, a random draw or a ledger.
 */
export function createW3PortDoubles(options: W3PortDoubleOptions = {}): W3Ports {
  const custodyBalances = options.custodyBalances ?? {};
  const auctions = options.auctions ?? {};
  const insolvencyRecords = options.insolvencyRecords ?? {};
  const suspended = new Set(options.suspendedCases ?? []);
  const claimHolders = options.claimHolders ?? {};
  const componentIds = options.constitutionComponentIds ?? [];
  const allowedKinds = new Set(options.allowedComponentKinds ?? []);
  const violations = options.higherLawViolations ?? {};
  const landFundBalance = options.landFundBalance ?? 0;
  const landFundDedicated = options.landFundDedicated ?? true;
  const properties = options.properties ?? {};
  const untransferable = new Set(options.untransferableProperties ?? []);
  const placeDistricts = options.placeDistricts ?? {};
  const distances = options.distances ?? {};
  const nonExecutable = options.nonExecutableSpecifications ?? {};

  return {
    custody: {
      exists: (custodyId) => Object.hasOwn(custodyBalances, custodyId),
      balanceOf: (request) => custodyBalances[request.custodyId] ?? 0,
      inMoneySupply: (custodyId) => Object.hasOwn(custodyBalances, custodyId),
    },
    auction: {
      readingFor: (auctionId) => auctions[auctionId],
    },
    insolvency: {
      recordFor: (request) => insolvencyRecords[request.caseId],
      statusOf: (caseId) => insolvencyRecords[caseId]?.status,
      isIndividualRecoverySuspended: (caseId) => suspended.has(caseId),
    },
    rightsHolder: {
      holderOf: (claimId) => claimHolders[claimId],
    },
    constitution: {
      currentComponentIds: () => componentIds,
      isComponentKindAllowed: (request) => allowedKinds.has(request.componentKind),
    },
    higherLaw: {
      firstViolation: (request) => violations[key(request.change['kind'] as string, request.stage)],
    },
    landFund: {
      accountId: () => options.landFundAccountId ?? 'land-fund',
      balanceOf: () => landFundBalance,
      isDedicated: () => landFundDedicated,
    },
    property: {
      recordFor: (request) => properties[request.propertyId],
      isTransferable: (propertyId) =>
        Object.hasOwn(properties, propertyId) && !untransferable.has(propertyId),
      holderOf: (propertyId) => properties[propertyId]?.holderId,
    },
    districts: {
      districtOfPlace: (request) => placeDistricts[request.placeId],
      distanceM: (request) => distances[key(request.fromLocationId, request.toLocationId)],
    },
    composite: {
      check: (request) =>
        nonExecutable[request.specification.specificationId] ?? { executable: true },
    },
  };
}
