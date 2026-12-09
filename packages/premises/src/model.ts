import type { PrincipalControlChanged } from '@aivilization/authority';
import type {
  ResourceControl,
  PrincipalControl,
  ResourcePrincipal,
  PrincipalAuthorization,
  PrincipalOperationRequest,
  PrincipalAuthorizationPort,
  ResourceControlPolicy,
  Controller,
  ControlAuthorizationPort,
} from '@aivilization/authority';
import type { Inventory } from '@aivilization/economy';
import type {
  PremisesFacilityUsePolicy,
  ServiceFacilityEndowment,
  TownFacilitiesPolicy,
} from './facilities';
import type {
  MaterialReservation,
  ProductionSession,
  ProductionEndReason,
  MaterialAllocation,
} from '@aivilization/materials';
import type { BuiltStockLedger } from './builtStock/aggregate';
import type { UtilityNetworkLedger } from './network/state';
import type { EnvironmentFieldLedger } from './environment/field';
import type { WasteStockLedger } from './environment/waste';
export type PremisesUse =
  | 'residence'
  | 'production'
  | 'social'
  | 'education'
  | 'healthcare'
  | 'market'
  | 'food';
export const FIXTURE_KINDS = [
  'workstations',
  'careStations',
  'teachingStations',
  'storageUnits',
] as const;
export type FixtureKind = (typeof FIXTURE_KINDS)[number];
export type PremisesBlueprint = {
  readonly primaryUse: PremisesUse;
  readonly floorArea: number;
  readonly capacity: number;
  readonly fixtures: Readonly<Record<FixtureKind, number>>;
};
export type PremisesPolicy = {
  readonly version: 'resident-premises-v2';
  readonly control: ResourceControlPolicy;
  readonly maxSites: number;
  readonly maxProjects: number;
  readonly maxProjectsPerController: number;
  readonly maxFloorArea: number;
  readonly maxWorkers: number;
  readonly maxReservations: number;
  readonly maxShiftMs: number;
  readonly settlementIntervalMs: number;
  readonly areaPerOccupant: number;
  readonly maxStoragePerArea: number;
  readonly baseMaterialsPerArea: Inventory;
  readonly fixtureMaterials: Readonly<Record<FixtureKind, Inventory>>;
  readonly workMsPerArea: number;
  readonly fixtureWorkMs: Readonly<Record<FixtureKind, number>>;
  readonly energyPerWorkHour: number;
  readonly satietyPerWorkHour: number;
  readonly maintenanceFraction: number;
  readonly refitFraction: number;
  readonly demolitionWorkFraction: number;
  readonly salvageFraction: number;
  readonly wearIntervalMs: number;
  readonly wearPerInterval: number;
};
/** An explicitly seeded institution, separate from geometry and construction physics. */
export type PublicLandUsePolicy = {
  readonly version: 'public-construction-use-v1';
  readonly revision: number;
  readonly mode: 'open-with-funded-project' | 'authorization-required';
  readonly maxActiveProjectsPerController: number;
  readonly provenance: string;
};
export type ConstructionSite = {
  readonly id: string;
  readonly parentLocationId: string;
  readonly usableFloorArea: number;
  readonly occupiedFloorArea: number;
  readonly reservedFloorArea: number;
  readonly accessTravelMs: number;
  readonly revision: number;
  readonly source: 'scenario-seed' | 'authorized-extension';
  readonly sourceId: string;
};
export type PremisesAccess = {
  readonly entry: 'public' | 'listed';
  readonly visitors: readonly string[];
  readonly operators: readonly string[];
  readonly residents: readonly string[];
  /**
   * The controller's standing declaration that anyone may register residence here while it has
   * room (premises-open-residence-v1). Absent: only the controller and named residents may.
   */
  readonly residence?: 'open';
  /**
   * The controller's posted price per hour of care or teaching station time for people who do not
   * operate the building (town-facilities-v1). Absent: free.
   */
  readonly usePricePerHour?: number;
  /** The controlling collective's common account that receives the price. */
  readonly usePriceAccountId?: string;
};
/** Lets controllers open a residence building to anyone; see `PremisesAccess.residence`. */
export const PREMISES_OPEN_RESIDENCE_POLICY = { version: 'premises-open-residence-v1' } as const;
export type PremisesOpenResidencePolicy = typeof PREMISES_OPEN_RESIDENCE_POLICY;
export type PremisesBuilding = {
  readonly id: string;
  readonly siteId: string;
  readonly locationId: string;
  readonly ownerId: string;
  readonly control: ResourceControl | PrincipalControl;
  readonly title: string;
  readonly blueprint: PremisesBlueprint;
  readonly condition: number;
  readonly status: 'operational' | 'closed' | 'demolished';
  readonly access: PremisesAccess;
  readonly embodied: Inventory;
  /** Physical demolition remains, still controlled and awaiting collection at the site. */
  readonly salvage: Inventory;
  readonly footprintReleased: boolean;
  readonly wearSettledAt: number;
  readonly revision: number;
  readonly at: number;
};
export type ConstructionPlan = {
  readonly modelVersion: 'resident-premises-v2';
  readonly blueprint: PremisesBlueprint;
  readonly materials: Inventory;
  readonly workMs: number;
  readonly energyCost: number;
  readonly satietyCost: number;
  readonly addedFloorArea: number;
  readonly repairPoints: number;
};
export type ConstructionProject = {
  readonly principalAuthorization?: PrincipalAuthorization<PrincipalOperationRequest>;
  readonly id: string;
  readonly kind: 'build' | 'modify' | 'maintain' | 'demolish';
  readonly buildingId: string;
  readonly workLocationId: string;
  readonly siteId: string;
  readonly controller: ResourcePrincipal;
  readonly createdBy: string;
  readonly decisionId?: string;
  readonly title: string;
  readonly description: string;
  readonly plan: ConstructionPlan;
  readonly workers: readonly string[];
  readonly reservations: readonly {
    readonly id: string;
    readonly sourceStockId: string;
    readonly committedRevision: number;
    readonly materials: Inventory;
  }[];
  readonly landUse: {
    readonly policyVersion: string;
    readonly revision: number;
    readonly authorityId: string;
  };
  readonly progressMs: number;
  readonly session?: ProductionSession;
  readonly lastStop?: {
    readonly actorId: string;
    readonly at: number;
    readonly reason: ProductionEndReason;
  };
  readonly status: 'open' | 'completed' | 'cancelled';
  readonly settlementBlock?: { readonly reason: string; readonly at: number };
  readonly revision: number;
  readonly at: number;
};
export type PremisesState = {
  readonly resourcePrincipals?: { readonly version: 'premises-resource-principals-v2' };
  readonly principalReceipts?: Readonly<Record<string, PremisesPrincipalReceipt>>;
  readonly serviceFacilityEndowments?: Readonly<Record<string, ServiceFacilityEndowment>>;
  readonly facilityUsePolicy?: PremisesFacilityUsePolicy;
  readonly openResidence?: PremisesOpenResidencePolicy;
  readonly townFacilities?: TownFacilitiesPolicy;
  readonly policy: PremisesPolicy;
  readonly landUsePolicy: PublicLandUsePolicy;
  readonly sites: Readonly<Record<string, ConstructionSite>>;
  readonly buildings: Readonly<Record<string, PremisesBuilding>>;
  readonly projects: Readonly<Record<string, ConstructionProject>>;
  /**
   * built-stock-v1 (W2a Track B): the durable building ledger, its definition law, and demolition
   * salvage/waste. Absent on every town that has not enabled the feature, so legacy bytes are
   * unchanged; the Wave 0 `buildings` map above is the older `town-construction` path and is not
   * touched by this slice.
   */
  readonly builtStock?: BuiltStockLedger;
  /**
   * utility-network-v1 (W2a Track U): network assets, connections, meters, bills and period facts.
   * Absent on every town that has not enabled the feature, so legacy bytes are unchanged.
   */
  readonly utilityNetwork?: UtilityNetworkLedger;
  /**
   * waste-stock-v1 (W2a Track U): the place waste ledger. Absent when the feature is off; the same
   * committed stocks are the waste-pile field source.
   */
  readonly wasteStock?: WasteStockLedger;
  /**
   * environment-field-v1 (W2a Track U): place-level field readings, committed sources and exposure
   * facts. Absent when the feature is off; never read by another place.
   */
  readonly environmentFields?: EnvironmentFieldLedger;
};
export type PremisesPrincipalReceipt = {
  readonly id: string;
  readonly at: number;
  readonly authorization: PrincipalAuthorization<PrincipalOperationRequest>;
};
export type PremisesEvent =
  | {
      readonly type: 'PremisesResourcePrincipalsEnabled';
      readonly policy: { readonly version: 'premises-resource-principals-v2' };
    }
  | {
      readonly type: 'PremisesPrincipalOperationRecorded';
      readonly receipt: PremisesPrincipalReceipt;
    }
  | { readonly type: 'ServiceFacilityEndowed'; readonly endowment: ServiceFacilityEndowment }
  | { readonly type: 'PremisesFacilityUseEnabled'; readonly policy: PremisesFacilityUsePolicy }
  | { readonly type: 'PremisesOpenResidenceEnabled'; readonly policy: PremisesOpenResidencePolicy }
  | { readonly type: 'PremisesTownFacilitiesEnabled'; readonly policy: TownFacilitiesPolicy }
  | {
      readonly type: 'PremisesEnabled';
      readonly policy: PremisesPolicy;
      readonly landUsePolicy: PublicLandUsePolicy;
    }
  | { readonly type: 'ConstructionSiteRegistered'; readonly site: ConstructionSite }
  | { readonly type: 'ConstructionSiteChanged'; readonly site: ConstructionSite }
  | { readonly type: 'PremisesPrincipalControlChanged'; readonly change: PrincipalControlChanged }
  | { readonly type: 'PremisesBuildingChanged'; readonly building: PremisesBuilding }
  | { readonly type: 'ConstructionProjectChanged'; readonly project: ConstructionProject }
  | {
      readonly type: 'ConstructionResourcesAllocated';
      readonly evidenceId: string;
      readonly projectId: string;
      readonly allocations: readonly MaterialAllocation[];
    }
  | {
      readonly type: 'PremisesDemolished';
      readonly buildingId: string;
      readonly projectId: string;
      readonly consumed: Inventory;
      readonly recovered: Inventory;
      readonly waste: Inventory;
    }
  | {
      readonly type: 'PremisesSalvageCollected';
      readonly buildingId: string;
      readonly actorId: string;
      readonly items: Inventory;
      readonly at: number;
      readonly decisionId?: string;
    };
export type PremisesPorts = {
  readonly authorizePrincipal?: PrincipalAuthorizationPort<PrincipalOperationRequest>;
  readonly principalAvailable?: (principal: ResourcePrincipal) => boolean;
  readonly exists: (actor: string) => boolean;
  readonly present: (actor: string, parentLocation: string) => boolean;
  readonly idle: (actor: string) => boolean;
  readonly body: (
    actor: string,
  ) => { readonly energy: number; readonly satiety: number; readonly capable: boolean } | undefined;
  readonly reservation: (id: string) => MaterialReservation | undefined;
  readonly stockLocation: (stockId: string) => string | undefined;
  readonly authorize: ControlAuthorizationPort;
  readonly controlAvailable: (controller: Controller) => boolean;
  readonly siteGrant: (
    siteId: string,
    controller: ResourcePrincipal,
    projectId: string,
    floorArea: number,
  ) =>
    | { readonly authorityId: string; readonly policyVersion: string; readonly revision: number }
    | undefined;
  readonly occupiedOrReserved: (buildingId: string) => number;
  readonly hasObligations: (buildingId: string) => boolean;
  readonly sessionReserved: (project: ConstructionProject) => boolean;
};
/** What someone may do in a building; each grant list on the building answers one of these. */
export const PREMISES_USE_SCOPES = ['entry', 'operate', 'store', 'reside'] as const;
export type PremisesUseScope = (typeof PREMISES_USE_SCOPES)[number];
