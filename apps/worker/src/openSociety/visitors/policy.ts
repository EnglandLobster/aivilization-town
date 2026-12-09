/**
 * The `visitors-v1` feature module (Track V).
 *
 * One feature = one strategy key + one definition directory (`w2.visitors`) + this registration
 * row. The row already exists in Wave 0's generalized registry and is off by default; this module
 * binds the definition's visitor identities, the light session policy and an empty catalog
 * fragment (no tool and no Skill page is added in W2a).
 */
import type { SeasonalVisitorCalendar, VisitorIdentity } from '@aivilization/society';
import {
  DEFAULT_VISITOR_CALENDAR,
  DEFAULT_VISITOR_SESSION_POLICY,
  type VisitorSessionPolicy,
} from '@aivilization/society';
import type { TownDefinition } from '@aivilization/world';
import { featureRegistration, type FeatureRegistration } from '../featureRegistry';
import type { FeatureCatalogFragment } from '../featureCatalogFragments';

export const VISITORS_V1_KEY = 'visitors-v1' as const;
export const VISITORS_V1_POLICY_VERSION = 'visitors-v1' as const;

export const VISITORS_V1_REGISTRATION: FeatureRegistration = featureRegistration(VISITORS_V1_KEY);

export type VisitorsV1Policy = {
  readonly version: typeof VISITORS_V1_POLICY_VERSION;
  readonly identities: readonly VisitorIdentity[];
  readonly calendar: SeasonalVisitorCalendar;
  readonly session: VisitorSessionPolicy;
};

/** True only when the town explicitly enabled the feature; off by default. */
export function visitorsV1Active(enabled: readonly string[]): boolean {
  return enabled.includes(VISITORS_V1_KEY);
}

/** The definition's visitor identities, when its `w2` part carries them. */
export function visitorsV1IdentitiesOf(definition: TownDefinition): readonly VisitorIdentity[] {
  return definition.w2?.visitors ?? [];
}

/** The policy a town runs; the calendar and session defaults are versioned policy, not content. */
export function visitorsV1Policy(
  definition: TownDefinition,
  calendar: SeasonalVisitorCalendar = DEFAULT_VISITOR_CALENDAR,
  session: VisitorSessionPolicy = DEFAULT_VISITOR_SESSION_POLICY,
): VisitorsV1Policy {
  return {
    version: VISITORS_V1_POLICY_VERSION,
    identities: visitorsV1IdentitiesOf(definition).map((identity) => ({ ...identity })),
    calendar: {
      ...calendar,
      rules: calendar.rules.map((rule) => ({ ...rule })),
    },
    session: { ...session },
  };
}

/** The feature adds no tool and no Skill page in W2a: visitor acts are the visitor's own. */
export function visitorsV1CatalogFragment(): FeatureCatalogFragment {
  return { feature: VISITORS_V1_KEY, tools: [], skillPages: [] };
}
