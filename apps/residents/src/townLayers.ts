import { TOWN_REPLY_WAKE, townV2BodyFeatures, townV2LifeFeatures } from '@aivilization/worker';
import type { createTownManifest } from '@aivilization/worker';

/**
 * The body/life layer flags one `init` command selects. The base bundle is chosen exactly once —
 * `--life` brings its own body, routines, interrupts and readable-time policies — and optional
 * capabilities are added on top without replacing any policy object. Spreading the body bundle
 * after the life bundle used to reset the `--life` interrupt terms to a bare `true`, silently
 * dropping sleep deferral and the social cap.
 */
type TownInitInput = NonNullable<Parameters<typeof createTownManifest>[0]>;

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
    const life = townV2LifeFeatures(districts);
    return {
      ...life,
      publicRegistries: true as const,
      marketStreet: true as const,
      ...stage2,
      ...(values.nearby ? { nearby: true as const } : {}),
      ...(values.mood ? { mood: true as const } : {}),
      // reply-wake-v1 joins the life interrupt terms; it never replaces them.
      ...(values['reply-wake']
        ? { interrupts: { ...life.interrupts, replyWake: TOWN_REPLY_WAKE } }
        : {}),
      // appointments-v1 (the body keeps them) and social-need-v1 (folded from face-to-face talk).
      ...(values.appointments ? { appointments: true as const } : {}),
      ...(values['social-need'] ? { socialNeed: true as const } : {}),
    };
  }
  if (values['reply-wake']) throw new Error('reply-wake-requires-life');
  if (values.appointments) throw new Error('appointments-require-life');
  if (values['social-need']) throw new Error('social-need-requires-life');
  const body =
    values.body || values.nearby || values.mood ? townV2BodyFeatures(districts) : undefined;
  return {
    ...body,
    ...(values.nearby ? { nearby: true as const } : {}),
    ...(values.mood ? { mood: true as const } : {}),
    ...stage2,
  };
}
