/**
 * Memory architecture rework, phase 1 lane A: input options for the complete authorized fact
 * projection and the necessary-facts query.
 *
 * The shared output contract (fact, projection, detail, necessary item/result, decision types,
 * categories, roles, channels and version constants) lives in `@aivilization/memory` and is
 * re-exported here so lane A, the resident driver and the independent audit use one definition.
 * World facts are generated in full before any presentation limit is applied; each keeps its
 * original reference, the viewer's role, source, objective occurrence time and learned time.
 */
import type { NecessaryDecisionType } from '@aivilization/memory';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

export {
  AUTHORIZED_FACT_PROJECTION_VERSION,
  NECESSARY_FACTS_VERSION,
  authorizedFactRef,
  permissionScopeKey,
} from '@aivilization/memory';
export type {
  AuthorizedFact,
  AuthorizedFactChannel,
  AuthorizedFactDetail,
  AuthorizedFactProjection,
  AuthorizedFactRole,
  AuthorizedFactSource,
  AuthorizedFactsPresentation,
  AuthorizedFactsPresentationLimits,
  FactPermissionScope,
  NecessaryDecisionType,
  NecessaryFactCategory,
  NecessaryFactItem,
  NecessaryFactsResult,
  SupplementalFactChannel,
} from '@aivilization/memory';

export type AuthorizedFactProjectionOptions = {
  /** Simulated instant the view is read at; defaults to the state's clock. */
  readonly now?: number;
  /** Expected world commit point; rejected when it differs from `state.revision`. */
  readonly commitPrefix?: number;
  /** Explicit learned-time evidence keyed by event/source id or original reference. */
  readonly learnedAtByEvent?: Readonly<Record<string, number>>;
  /** Explicit learned-time evidence keyed by `sourceId`. */
  readonly learnedAtBySource?: Readonly<Record<string, number>>;
  /**
   * Revocation instants by permission scope key (`enterprise:<id>`, `collective:<id>`, ...).
   * A fact learned after revocation is not shown; one learned before it is kept.
   */
  readonly revokedAtByScope?: Readonly<Record<string, number>>;
  /** Refs already learned through conversation/receipts when no revocation instant is recorded. */
  readonly knownBeforeRevocationRefs?: readonly string[];
};

export type NecessaryFactsInput = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly viewerId: string;
  readonly decisionType: NecessaryDecisionType;
  readonly counterpartyId?: string;
  /** Expected world commit point; rejected when it differs from `state.revision`. */
  readonly commitPrefix?: number;
  readonly now?: number;
  readonly learnedAtByEvent?: Readonly<Record<string, number>>;
  readonly learnedAtBySource?: Readonly<Record<string, number>>;
  readonly revokedAtByScope?: Readonly<Record<string, number>>;
  readonly knownBeforeRevocationRefs?: readonly string[];
};
