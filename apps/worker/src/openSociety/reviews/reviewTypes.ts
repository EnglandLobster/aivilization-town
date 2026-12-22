/**
 * Stage 2 unified reviews (`attested-reviews-v1`). The domain types and pure decisions live in
 * `@aivilization/information`; this module re-exports them and keeps the worker-side read/write
 * port signatures plus the `FactRef`-typed aliases. One review record per (fact, author); the fact
 * is resolved by the single resolver in `facts/factRef.ts`.
 *
 * Evidence level: `脚本`.
 */
export { emptyReviewStore, isReviewStarBand, reviewById } from '@aivilization/information';
export type { ReviewEvent, ReviewStoreState } from '@aivilization/information';
