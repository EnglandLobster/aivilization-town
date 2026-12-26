/**
 * The right to use somebody's place over a period: a lease of the whole of it, or of some of a
 * home's beds. Pure rules: who already has it when, and whether a right is in force.
 */

/** What is let: a place on the map, or a property by its register ID. */
export type ServiceAssetRef = { readonly kind: 'space' | 'property'; readonly id: string };

export type ServiceUseRightGrant = {
  readonly grantId: string;
  /** The agreement it was let by. */
  readonly agreementId: string;
  readonly asset: ServiceAssetRef;
  readonly customerId: string;
  readonly providerId: string;
  readonly from: number;
  readonly to: number;
  /** The rent for the whole period, in cents. */
  readonly priceCents: number;
  /** So many beds of a home. Absent: the whole of the asset, and nobody else has it meanwhile. */
  readonly capacityUnits?: number;
  readonly grantedAt: number;
  readonly status: 'active' | 'expired';
  readonly locationId?: string;
};

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export const isLetByNumber = (right: { readonly capacityUnits?: number }): boolean =>
  right.capacityUnits !== undefined;

/**
 * The right in force that already takes the asset in the wanted time, if any. Beds let by number
 * stand beside each other: whether there are that many is for whoever lets them to decide, who
 * knows how many people live there. Who has a place may let it on, or beds in it: an innkeeper does.
 */
export function conflictingUseRight(
  grants: readonly ServiceUseRightGrant[],
  wanted: Pick<ServiceUseRightGrant, 'asset' | 'from' | 'to' | 'capacityUnits'> &
    Partial<Pick<ServiceUseRightGrant, 'customerId' | 'providerId'>>,
): ServiceUseRightGrant | undefined {
  return grants.find(
    (grant) =>
      grant.status === 'active' &&
      grant.customerId !== wanted.providerId &&
      grant.providerId !== wanted.customerId &&
      !(isLetByNumber(grant) && isLetByNumber(wanted)) &&
      grant.asset.kind === wanted.asset.kind &&
      grant.asset.id === wanted.asset.id &&
      grant.from < wanted.to &&
      wanted.from < grant.to,
  );
}

export const useRightCoversInstant = (
  grant: Pick<ServiceUseRightGrant, 'from' | 'to'>,
  at: number,
): boolean => at >= grant.from && at < grant.to;

export const useRightIsLive = (grant: ServiceUseRightGrant, at: number): boolean =>
  grant.status === 'active' && useRightCoversInstant(grant, at);

/** Throws `invalid-service-use-right:<detail>`. */
export function assertServiceUseRightGrant(grant: ServiceUseRightGrant): void {
  const fail = (detail: string): never => {
    throw new Error(`invalid-service-use-right:${detail}`);
  };
  if (![grant.grantId, grant.agreementId, grant.customerId, grant.providerId].every(isName))
    fail('id');
  if (!['space', 'property'].includes(grant.asset?.kind) || !isName(grant.asset.id)) fail('asset');
  if (!isWhole(grant.from) || !isWhole(grant.to) || grant.to <= grant.from) fail('window');
  if (!isWhole(grant.grantedAt)) fail('granted-at');
  if (!isWhole(grant.priceCents)) fail('price');
  if (!['active', 'expired'].includes(grant.status)) fail('status');
  if (
    grant.capacityUnits !== undefined &&
    !(isWhole(grant.capacityUnits) && grant.capacityUnits > 0)
  )
    fail('beds');
}
