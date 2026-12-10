/**
 * `@aivilization/knowledge`: invention artifacts, their lineage and who holds them (RFC W2b §3).
 *
 * The package is a new language beside `information`: a non-rival, copyable, secretable stock. It
 * depends only on the two dependency-free foundation packages (`sim-core` for content-addressed
 * ids, `authority` for the subject and grant kernel) and owns no content name. The laws that turn
 * an artifact into output stay in `materials`; review and pricing stay in `world` through ports.
 *
 * Wave 0 freezes contracts only: no aggregate, no handler, no business logic.
 */
export * from './inventionRegistry';
export * from './knowledgeTransfer';
export * from './registry';
export * from './lineage';
export * from './transfer';

// W3 Wave 0 contracts: cross-family composite artifacts, patents and licences, and the business
// format template with its franchise agreement.
export * from './composite';
export * from './compositeRegistry';
export * from './patents';
export * from './patentsLedger';
export * from './formats';
export * from './formatsLedger';
