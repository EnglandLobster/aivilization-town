import type { OpenAgentMoodPolicy } from '@aivilization/agent-runtime';
import type { OpenSocietyManifest } from '../types';

/**
 * resident-mood-v1 adapter for the worker's direct world-policy assembly. `openWorldPolicies` is
 * derived from the world projection and intentionally does not carry the manifest's stage 2
 * policies; commands that settle mood (advance, material production pace, see-doctor) need the
 * policy alongside them. Absent: the object is returned untouched, so a town without mood keeps
 * byte-identical policies.
 */
export function withMoodWorldPolicy<T extends object>(
  manifest: Pick<OpenSocietyManifest, 'policy'>,
  policies: T,
): T & { readonly mood?: OpenAgentMoodPolicy } {
  const mood = manifest.policy.mood;
  return mood === undefined ? policies : { ...policies, mood };
}
