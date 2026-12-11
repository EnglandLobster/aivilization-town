/**
 * The `visitors-v1` feature module (Track V).
 *
 * One feature = one strategy key + one definition directory (`w2.visitors`) + its registration
 * row (in the generalized registry, off by default); this module binds the definition's visitor
 * identities and the light session policy (no tool and no Skill page is added in W2a).
 */
import type { SeasonalVisitorCalendar, VisitorIdentity } from '@aivilization/society';
import {
  DEFAULT_VISITOR_CALENDAR,
  DEFAULT_VISITOR_SESSION_POLICY,
  type VisitorSessionPolicy,
} from '@aivilization/society';
import type { TownDefinition } from '@aivilization/world';
const VISITORS_V1_POLICY_VERSION = 'visitors-v1' as const;

type VisitorsV1Policy = {
  readonly version: typeof VISITORS_V1_POLICY_VERSION;
  readonly identities: readonly VisitorIdentity[];
  readonly calendar: SeasonalVisitorCalendar;
  readonly session: VisitorSessionPolicy;
};

/** The definition's visitor identities, when its `w2` part carries them. */
function visitorsV1IdentitiesOf(definition: TownDefinition): readonly VisitorIdentity[] {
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
