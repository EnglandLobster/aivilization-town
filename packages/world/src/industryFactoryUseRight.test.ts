import { describe, expect, test } from 'vitest';
import { createWorldProjection } from './projection';
import { writeServiceProjection, emptyServiceProjectionState } from './serviceProjection';
import { factoryUseRightRefusal } from './industryFactory';

const baseProjection = createWorldProjection({ agents: [] });

function projectionWithGrant(input: {
  readonly status: 'active' | 'expired';
  readonly kind: 'equipment' | 'space';
  readonly id: string;
  readonly from: number;
  readonly to: number;
  readonly customerId?: string;
}) {
  const grant = {
    grantId: 'grant-1',
    orderId: 'order-1',
    asset: { kind: input.kind, id: input.id },
    customerId: input.customerId ?? 'owner-1',
    providerId: 'provider-1',
    from: input.from,
    to: input.to,
    grantedAt: input.from,
    status: input.status,
    ...(input.kind === 'space' ? { locationId: input.id } : {}),
  };
  return writeServiceProjection(baseProjection, {
    ...emptyServiceProjectionState(),
    useRights: { [grant.grantId]: grant },
  });
}

describe('factory line use rights (S6)', () => {
  test('an active rented equipment or space right covers a start; expiry refuses with a stable reason', () => {
    const input = {
      enterpriseId: 'firm-1',
      ownerAgentId: 'owner-1',
      workerId: 'worker-1',
      sitePlaceId: 'site-1',
      at: 100,
      through: 200,
    };
    expect(
      factoryUseRightRefusal({
        ...input,
        projection: projectionWithGrant({
          status: 'active',
          kind: 'equipment',
          id: 'provider-firm',
          from: 0,
          to: 1_000,
        }),
      }),
    ).toBeUndefined();
    expect(
      factoryUseRightRefusal({
        ...input,
        projection: projectionWithGrant({
          status: 'expired',
          kind: 'equipment',
          id: 'provider-firm',
          from: 0,
          to: 100,
        }),
      }),
    ).toBe('factory:use-right-expired');
    expect(
      factoryUseRightRefusal({
        ...input,
        projection: projectionWithGrant({
          status: 'active',
          kind: 'space',
          id: 'site-1',
          from: 0,
          to: 1_000,
        }),
      }),
    ).toBeUndefined();
    expect(
      factoryUseRightRefusal({
        ...input,
        projection: projectionWithGrant({
          status: 'active',
          kind: 'space',
          id: 'site-1',
          from: 0,
          to: 150,
        }),
      }),
    ).toBe('factory:use-right-expired');
  });

  test('own assets need no grant; an unrelated expired grant does not block an own site', () => {
    expect(factoryUseRightRefusal({ ...baseInput(), projection: baseProjection })).toBeUndefined();
    expect(
      factoryUseRightRefusal({
        ...baseInput(),
        projection: projectionWithGrant({
          status: 'expired',
          kind: 'space',
          id: 'other-site',
          from: 0,
          to: 100,
        }),
      }),
    ).toBeUndefined();
  });
});

function baseInput() {
  return {
    enterpriseId: 'firm-1',
    ownerAgentId: 'owner-1',
    workerId: 'worker-1',
    sitePlaceId: 'site-1',
    at: 100,
    through: 200,
  } as const;
}
