import { townV2BodyFeatures, townV2LifeFeatures } from '@aivilization/worker';
import type { createTownManifest } from '@aivilization/worker';

/**
 * The body/life layer flags one `init` command selects. The base bundle is chosen exactly once —
 * `--life` brings its own body, routines, interrupts and readable-time policies — and optional
 * capabilities are added on top without replacing any policy object. Spreading the body bundle
 * after the life bundle used to reset the `--life` interrupt terms to a bare `true`, silently
 * dropping sleep deferral and the social cap.
 */
export type TownInitInput = NonNullable<Parameters<typeof createTownManifest>[0]>;

export function townLayerFlags(
  values: Readonly<Record<string, unknown>>,
  districts: number,
): Partial<TownInitInput> {
  const stage2 = {
    ...(values['attested-reviews']
      ? {
          publicRegistries: true as const,
          marketStreet: true as const,
          attestedReviews: true as const,
        }
      : {}),
    ...(values['city-ledgers']
      ? {
          publicRegistries: true as const,
          marketStreet: true as const,
          attestedReviews: true as const,
          cityLedgers: true as const,
        }
      : {}),
    ...(values.follow ? { publicRegistries: true as const, follow: true as const } : {}),
    ...(values.household ? { household: true as const } : {}),
  };
  if (values.life) {
    return {
      ...townV2LifeFeatures(districts),
      publicRegistries: true as const,
      marketStreet: true as const,
      ...stage2,
      ...(values.nearby ? { nearby: true as const } : {}),
      ...(values.mood ? { mood: true as const } : {}),
    };
  }
  const body =
    values.body || values.nearby || values.mood ? townV2BodyFeatures(districts) : undefined;
  return {
    ...body,
    ...(values.nearby ? { nearby: true as const } : {}),
    ...(values.mood ? { mood: true as const } : {}),
    ...stage2,
  };
}
