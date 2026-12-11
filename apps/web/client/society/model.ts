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
  ObservationFlowSector,
  ObservationSector,
  SocietyBrainLayer,
  SocietyLedgerLine,
  SocietyMoneyFlowMatrix,
  SocietyObservationDocument,
  SocietyObservationFrame,
  SocietyObservationMeta,
  SocietyPersonFrame,
  SocietyPlaceObservation,
  SocietyQuote,
  SocietyRelationship,
  SocietyResidentCard,
  SocietyW1Layer,
  SocietyW2aLayer,
} from '@aivilization/observability';

export type SocietyDocument = SocietyObservationDocument;
export type SocietyMeta = SocietyObservationMeta;
export type SocietyFrame = SocietyObservationFrame;
export type SocietyPerson = SocietyPersonFrame;
export type SocietyPlace = SocietyPlaceObservation;
export type SocietyCard = SocietyResidentCard;
export type SocietyQuoteView = SocietyQuote;
export type SocietyRelationshipView = SocietyRelationship;
export type SocietyLedgerLineView = SocietyLedgerLine;
export type SocietyMoneyMatrix = SocietyMoneyFlowMatrix;
export type SocietyBrains = SocietyBrainLayer;
export type SocietyW1 = SocietyW1Layer;
export type SocietyW2a = SocietyW2aLayer;
export type ActivityStage = ObservationActivityStage;
export type FlowSector = ObservationFlowSector;
export type Sector = ObservationSector;

/** The read-only layers the microscope can show. The two W1 and six W2a layers appear only when the town records their facts. */
export const SOCIETY_LAYERS = [
  'life',
  'flows',
  'brains',
  'industry',
  'enterprises',
  'districts',
  'builtStock',
  'population',
  'utilities',
  'environment',
  'visitors',
  'money',
  'fiscal',
  'brainCost',
] as const;
export type SocietyLayer = (typeof SOCIETY_LAYERS)[number];

/** Layers a document without a W1/W2a section can render. */
export const SOCIETY_BASE_LAYERS: readonly SocietyLayer[] = ['life', 'flows', 'brains'];

/** Where a document came from. A fixture is never presented as a live town. */
export const SOCIETY_SOURCE_MODES = ['live', 'replay', 'fixture'] as const;
export type SocietySourceMode = (typeof SOCIETY_SOURCE_MODES)[number];

export type SocietyTheme = 'light' | 'dark';

export type SocietyError = { readonly kind: string; readonly message: string };

/** A cursor on the replay timeline. `progress` runs from this keyframe to the next one. */
export type SocietyCursor = {
  readonly index: number;
  readonly at: number;
  readonly commit: number;
  readonly progress: number;
  readonly nextAt: number | null;
};

export type PlaceKindGroup =
  | 'residence'
  | 'commerce'
  | 'civic'
  | 'health'
  | 'education'
  | 'production'
  | 'other';

export const PLACE_GROUP_LABELS: Record<PlaceKindGroup, string> = {
  residence: '住宅',
  commerce: '商业',
  civic: '公共',
  health: '医疗',
  education: '教育',
  production: '生产',
  other: '其他',
};

export type PlaceNode = {
  readonly locationId: string;
  readonly label: string;
  readonly kind: string;
  readonly group: PlaceKindGroup;
  readonly groupLabel: string;
  /** Normalized, center-based rect (0-1), as recorded in the contract. */
  readonly normalized: { x: number; y: number; width: number; height: number };
  /** Pixel rect inside the map view box. */
  readonly rect: { x: number; y: number; width: number; height: number };
  readonly center: { x: number; y: number };
  readonly residential: boolean;
  readonly present: number;
  /** True when no rect was recorded and this is a deterministic grid slot. */
  readonly semantic: boolean;
};

export type PersonDot = {
  readonly residentId: string;
  readonly name: string;
  readonly initial: string;
  readonly tone: number;
  readonly locationId: string;
  readonly placeLabel: string;
  readonly stage: ActivityStage;
  readonly detail?: string;
  readonly x: number;
  readonly y: number;
};
