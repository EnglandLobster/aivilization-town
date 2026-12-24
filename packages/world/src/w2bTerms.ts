/**
 * The W2b contract part of a town definition (Wave 0).
 *
 * One optional `w2b` key beside `w1` and `w2`; `w2` is not touched and every earlier definition
 * serializes byte-for-byte because the key is absent. Every clause is optional: a town that
 * carries only the statistics clause is valid, and a town that enables a feature without its
 * clause is refused at founding. This is composition only; the mechanism behind each clause is
 * code plus a policy version supplied by a later track (RFC W2b §4 D1, §8).
 *
 * The information-side families (attestations, member scope, contacts, introductions, notices and
 * encounter recall) are deliberately absent: `world` may not depend on `information` (RFC §3
 * rejects that edge); their contracts live in `@aivilization/information` and the worker folds
 * their committed facts.
 */
import { assertPublicStatisticsTerms, type PublicStatisticsTerms } from '@aivilization/economy';
import { assertLossFactsTerms, type LossFactsTerms } from '@aivilization/materials';
import { assertHazardPhysicsTerms, type HazardPhysicsTerms } from '@aivilization/premises';
import { assertCommerceFreedomTerms, type CommerceFreedomTerms } from './w2bCommerceTerms';

/**
 * The W2b keys whose contract lives outside `world` (information side) or is a read-side
 * publication: a definition carries their clause as data, `world` checks only that each clause names
 * its own key, and the worker validates the content with the owning package.
 */
export const W2B_INFORMATION_CLAUSE_KEYS = [
  'contact-book-v1',
  'place-notices-v1',
  'encounter-recall-v1',
] as const;
export type W2bInformationClauseKey = (typeof W2B_INFORMATION_CLAUSE_KEYS)[number];
export type W2bInformationClauses = Readonly<
  Partial<Record<W2bInformationClauseKey, Readonly<Record<string, unknown>>>>
>;

/** The W2b definition clauses. */
export type W2bTerms = {
  readonly statistics?: PublicStatisticsTerms;
  readonly hazard?: HazardPhysicsTerms;
  readonly loss?: LossFactsTerms;
  /** Clauses of the information-side and read-side keys, as data (see the key list above). */
  readonly information?: W2bInformationClauses;
  /** Custom venues and bundles with prepaid cards (commercial freedom). */
  readonly commerce?: CommerceFreedomTerms;
};

const W2B_KEYS = [
  'statistics',
  'hazard',
  'loss',
  'information',
  'commerce',
] as const satisfies readonly (keyof W2bTerms)[];

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Throws `invalid-w2b-terms:<detail>`. */
export function assertW2bTerms(terms: W2bTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-w2b-terms:shape');
  for (const key of Object.keys(terms))
    if (!(W2B_KEYS as readonly string[]).includes(key))
      throw new Error(`invalid-w2b-terms:unknown:${key}`);
  const part = (name: string, assert: () => void) => {
    try {
      assert();
    } catch (error) {
      throw new Error(
        `invalid-w2b-terms:${name}:${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };
  if (terms.statistics !== undefined)
    part('statistics', () => assertPublicStatisticsTerms(terms.statistics!));
  if (terms.hazard !== undefined) part('hazard', () => assertHazardPhysicsTerms(terms.hazard!));
  if (terms.loss !== undefined) part('loss', () => assertLossFactsTerms(terms.loss!));
  if (terms.information !== undefined)
    part('information', () => assertW2bInformationClauses(terms.information!));
  if (terms.commerce !== undefined)
    part('commerce', () => assertCommerceFreedomTerms(terms.commerce!));
}

/** Each information clause is a record that names its own key (`feature` or `version`). */
function assertW2bInformationClauses(clauses: W2bInformationClauses): void {
  if (!isRecord(clauses)) throw new Error('shape');
  for (const [key, clause] of Object.entries(clauses)) {
    if (!(W2B_INFORMATION_CLAUSE_KEYS as readonly string[]).includes(key))
      throw new Error(`unknown:${key}`);
    if (!isRecord(clause) || (clause['feature'] !== key && clause['version'] !== key))
      throw new Error(`clause:${key}`);
  }
}

/** Every good name the W2b clauses introduce, for the definition's cross-part check. */
export function w2bNamedGoods(terms: W2bTerms): string[] {
  return [
    ...new Set([
      ...(terms.statistics?.priceBasket.items.map((item) => item.commodity) ?? []),
      ...Object.keys(terms.loss?.replacementPriceByCommodity ?? {}),
      ...(terms.loss === undefined ? [] : [terms.loss.ashCommodity, terms.loss.scrapCommodity]),
    ]),
  ];
}

/** Every industry tag the W2b clauses introduce (none frozen yet; kept for the cross check). */
export function w2bIndustryTags(terms: W2bTerms): string[] {
  void terms;
  return [];
}
