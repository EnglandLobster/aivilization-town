/**
 * `introductions-v1` for `county-town-2024-v2b`: an introduction cites at least one committed fact
 * and only mutual acceptance writes the two contact edges.
 */
export type IntroductionsClause = {
  readonly feature: 'introductions-v1';
  readonly requireFactRefs: boolean;
};

export const INTRODUCTIONS_CLAUSE: IntroductionsClause = {
  feature: 'introductions-v1',
  requireFactRefs: true,
};
