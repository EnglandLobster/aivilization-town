/**
 * The society microscope's own read model vocabulary.
 *
 * The data contract lives in `@aivilization/observability` (`society-observation-v1`); this module
 * only names the viewer's concepts — which layer is on screen, where the document came from, and
 * the derived shapes the map and panels render. Nothing here decides anything about the town: a
 * viewer may rearrange, label and summarize what was committed, never invent a fact.
 */
import type {
  ObservationActivityStage,
  SocietyQuote,
  SocietyRelationship,
  SocietyResidentCard,
} from '@aivilization/observability';
export type SocietyCard = SocietyResidentCard;
export type SocietyQuoteView = SocietyQuote;
export type SocietyRelationshipView = SocietyRelationship;
export type ActivityStage = ObservationActivityStage;
