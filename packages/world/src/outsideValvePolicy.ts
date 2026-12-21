/**
 * Deterministic scale-tapering policy for Outside World Node 0 (`outside-valve-policy-v1`).
 *
 * As a civilization scales from a single isolated town (N = 1) to a multi-town regional cluster
 * (3 -> 10 -> 20 -> 50 -> 100+ towns), Node 0's per-town external supply/demand/population valve
 * tapers monotonically so domestic inter-town circulation organically replaces external dependency
 * without hardcoded bans, tariffs, or price controls.
 */

export const OUTSIDE_VALVE_POLICY_VERSION = 'outside-valve-policy-v1' as const;

export const OUTSIDE_VALVE_SCALE_ANCHORS: readonly (readonly [
  townCount: number,
  valveScale: number,
])[] = Object.freeze([
  [1, 1.0],
  [3, 0.65],
  [10, 0.45],
  [20, 0.3],
  [50, 0.12],
  [100, 0.05],
]);

/**
 * Smooth monotonic piecewise-linear interpolation of Outside Node 0 valve scale by active town
 * count `N`. Exact anchor hits:
 *   N <= 1 -> 1.00
 *   N = 3  -> 0.65
 *   N = 10 -> 0.45
 *   N = 20 -> 0.30
 *   N = 50 -> 0.12
 *   N >= 100 -> 0.05
 */
export function computeOutsideValveScale(townCount: number): number {
  if (!Number.isFinite(townCount) || townCount <= 1) return 1.0;
  const first = OUTSIDE_VALVE_SCALE_ANCHORS[0]!;
  if (townCount <= first[0]) return first[1];
  for (let i = 1; i < OUTSIDE_VALVE_SCALE_ANCHORS.length; i += 1) {
    const [n0, s0] = OUTSIDE_VALVE_SCALE_ANCHORS[i - 1]!;
    const [n1, s1] = OUTSIDE_VALVE_SCALE_ANCHORS[i]!;
    if (townCount <= n1) {
      const t = (townCount - n0) / (n1 - n0);
      return Math.round((s0 + (s1 - s0) * t) * 10_000) / 10_000;
    }
  }
  return OUTSIDE_VALVE_SCALE_ANCHORS[OUTSIDE_VALVE_SCALE_ANCHORS.length - 1]![1];
}

/**
 * Share of cross-boundary trade volume handled internally between member towns:
 *   `interTownVolumeCents / (interTownVolumeCents + externalVolumeCents)`.
 * Returns `null` when total volume is zero (no trade data yet).
 */
export function computeInternalCirculationShare(input: {
  readonly interTownVolumeCents: number;
  readonly externalVolumeCents: number;
}): number | null {
  const internal = Math.max(
    0,
    Number.isFinite(input.interTownVolumeCents) ? input.interTownVolumeCents : 0,
  );
  const external = Math.max(
    0,
    Number.isFinite(input.externalVolumeCents) ? input.externalVolumeCents : 0,
  );
  const total = internal + external;
  if (total <= 0) return null;
  return Math.round((internal / total) * 10_000) / 10_000;
}
