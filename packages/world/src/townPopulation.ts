/**
 * Who a town starts with, as town-definition data: its residents and households, one by one. Initial conditions only, never fabricated autobiographical events or personality rules.
 *
 * Founding only: nothing here runs after a town exists.
 */
import { asAgentId, asLocationId, type AgentId, type LocationId } from '@aivilization/sim-core';

export type ExplicitResident = {
  readonly id: string;
  readonly displayName: string;
  readonly background: string;
  readonly acquaintances?: readonly string[];
  readonly locationId: string;
  readonly residenceLocationId: string | null;
  readonly educationScore: number;
  readonly balance: number;
  readonly residentialTier: number;
  readonly job: string | null;
  readonly inventory: Readonly<Record<string, number>>;
  /**
   * Durables already in use when the town opens (clothes worn, furniture at home), each until it
   * wears out at `expiresAt`; absent: none (every older definition).
   */
  readonly durablesInUse?: readonly DurableInUse[];
};

/** A durable put into use before the town opened: a lot that wears out at `expiresAt`. */
export type DurableInUse = {
  readonly commodity: string;
  readonly quantity: number;
  readonly utilityPoints: number;
  readonly expiresAt: number;
};

export type ExplicitPopulationTerms = {
  readonly kind: 'explicit';
  readonly residents: readonly ExplicitResident[];
  /** Households group residents; no mechanism reads them yet, so founding refuses any. */
  readonly households: readonly {
    readonly householdId: string;
    readonly memberIds: readonly string[];
  }[];
};

export type PopulationTerms = ExplicitPopulationTerms;

export type Physiology = {
  readonly energy: number;
  readonly satiety: number;
  readonly health: number;
};

/** A founding (or arriving) resident: identity plus the world agent's starting state. */
export type FoundingResident = {
  readonly id: AgentId;
  readonly displayName: string;
  readonly background: string;
  /** Present when the town tracks acquaintances (continuity, explicit populations). */
  readonly acquaintances?: readonly string[];
  readonly physiology: Physiology;
  readonly educationScore: number;
  readonly balance: number;
  readonly residentialTier: number;
  readonly job: string | null;
  readonly inventory: Readonly<Record<string, number>>;
  readonly durablesInUse?: readonly DurableInUse[];
  readonly locationId: LocationId | null;
  readonly residenceLocationId: LocationId | null;
};

/** Throws `invalid-population-terms:<detail>`; goods and occupations are checked by the definition. */
export function assertPopulationTerms(terms: PopulationTerms): void {
  const fail = (detail: string): never => {
    throw new Error(`invalid-population-terms:${detail}`);
  };
  if (typeof terms !== 'object' || terms === null) fail('shape');
  if (terms.kind !== 'explicit') fail(`kind:${String((terms as PopulationTerms).kind)}`);
  if (!Array.isArray(terms.residents) || terms.residents.length === 0) fail('residents');
  const ids = new Set<string>();
  for (const r of terms.residents) {
    if (typeof r.id !== 'string' || !r.id.trim() || ids.has(r.id)) fail(`resident-id:${r.id}`);
    ids.add(r.id);
    if (typeof r.displayName !== 'string' || !r.displayName.trim()) fail(`display-name:${r.id}`);
    if (typeof r.background !== 'string') fail(`background:${r.id}`);
    if (typeof r.locationId !== 'string' || !r.locationId) fail(`location:${r.id}`);
    if (!(Number.isFinite(r.educationScore) && r.educationScore >= 0)) fail(`education:${r.id}`);
    if (!(Number.isFinite(r.balance) && r.balance >= 0)) fail(`balance:${r.id}`);
    if (!(Number.isSafeInteger(r.residentialTier) && r.residentialTier >= 1))
      fail(`residential-tier:${r.id}`);
    for (const n of Object.values(r.inventory ?? fail(`inventory:${r.id}`)))
      if (!(Number.isFinite(n) && n > 0)) fail(`inventory:${r.id}`);
    for (const lot of r.durablesInUse ?? [])
      if (
        typeof lot.commodity !== 'string' ||
        !lot.commodity ||
        !(Number.isFinite(lot.quantity) && lot.quantity > 0) ||
        !(Number.isFinite(lot.utilityPoints) && lot.utilityPoints >= 0) ||
        !(Number.isSafeInteger(lot.expiresAt) && lot.expiresAt > 0)
      )
        fail(`durable-in-use:${r.id}`);
  }
  for (const r of terms.residents)
    for (const other of r.acquaintances ?? [])
      if (!ids.has(other) || other === r.id) fail(`acquaintance:${r.id}:${other}`);
  const members = new Set<string>();
  for (const h of terms.households ?? fail('households'))
    for (const id of h.memberIds) {
      if (!ids.has(id) || members.has(id)) fail(`household-member:${h.householdId}:${id}`);
      members.add(id);
    }
}

/** Every good and occupation the population terms name, for the definition's cross-checks. */
export function populationReferences(terms: PopulationTerms): {
  readonly goods: readonly string[];
  readonly occupations: readonly string[];
} {
  const goods = new Set<string>();
  const occupations = new Set<string>();
  for (const r of terms.residents) {
    for (const good of Object.keys(r.inventory)) goods.add(good);
    for (const lot of r.durablesInUse ?? []) goods.add(lot.commodity);
    if (r.job !== null) occupations.add(r.job);
  }
  return { goods: [...goods], occupations: [...occupations] };
}

/** Explicit residents as founding residents; `body` is their starting physiology. */
export function explicitPopulation(
  terms: ExplicitPopulationTerms,
  body: Physiology,
): FoundingResident[] {
  if (terms.households.length > 0) throw new Error('town-population-households-not-yet-supported');
  return terms.residents.map((r) => ({
    id: asAgentId(r.id),
    displayName: r.displayName,
    background: r.background,
    acquaintances: [...(r.acquaintances ?? [])],
    physiology: { ...body },
    educationScore: r.educationScore,
    balance: r.balance,
    residentialTier: r.residentialTier,
    job: r.job,
    inventory: { ...r.inventory },
    ...(r.durablesInUse === undefined || r.durablesInUse.length === 0
      ? {}
      : { durablesInUse: r.durablesInUse.map((lot) => ({ ...lot })) }),
    locationId: asLocationId(r.locationId),
    residenceLocationId:
      r.residenceLocationId === null ? null : asLocationId(r.residenceLocationId),
  }));
}
