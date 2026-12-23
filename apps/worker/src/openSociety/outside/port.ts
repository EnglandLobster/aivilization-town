/**
 * A town's port with the outside, out of its definition and its committed book: the one source of
 * what a resident reads, a planner reckons with and a trade settles at.
 */
import type { OutsidePort } from '@aivilization/economy';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

export function outsidePortOf(
  state: Pick<OpenSocietyState, 'w1'>,
  manifest: Pick<OpenSocietyManifest, 'townDefinition'>,
): OutsidePort | undefined {
  const definition = manifest.townDefinition;
  const terms = definition?.w1?.port;
  const book = state.w1?.port;
  return definition === undefined || terms === undefined || book === undefined
    ? undefined
    : { terms, seed: definition.id, book };
}
