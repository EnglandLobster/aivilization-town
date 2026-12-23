/**
 * `attribute-space-v1` economy side (W2a Track K): named points, normalization and hedonic value.
 *
 * The contract lives in `../attributeSpace.ts` (Wave 0). This directory adds the two pure pieces
 * Track K needs on the economy side: turning a commodity into its named point (with an explicit
 * legacy identity when the definition declares no attribute space) and evaluating the closed,
 * concave hedonic value map. Neither reads a clock or randomness (AGENTS.md §4).
 */
import type {
  AttributeDimension,
  AttributeSpaceTerms,
  HedonicPricing,
  NamedPoint,
} from '../attributeSpace';
