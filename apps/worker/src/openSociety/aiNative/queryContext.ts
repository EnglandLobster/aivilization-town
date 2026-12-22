import type { WorldCommandPolicies } from '@aivilization/world';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

export type QueryContext = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
};
