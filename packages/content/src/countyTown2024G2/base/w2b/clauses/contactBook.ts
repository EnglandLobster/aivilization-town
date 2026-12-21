/**
 * `contact-book-v1` for `county-town-2024-v2b`.
 *
 * Public counters (the noodle shop, grocery, inn, tearoom, repair shop, school and town hall) are
 * reachable by anyone and delivered to the role the place's charter names. The newcomer cohort is
 * the ~8% of households whose opening relations contain only their own household: the control arm
 * uses exactly this share so the two arms differ in nothing else.
 */
export type ContactBookClause = {
  readonly feature: 'contact-book-v1';
  readonly counters: readonly {
    readonly counterId: string;
    readonly subjectId: string;
    readonly deliveredToRole: string;
  }[];
  /** Share of opening households marked as "arrived under 30 days" (basis points, ~8%). */
  readonly newcomerCohortBps: number;
};

export const CONTACT_BOOK_CLAUSE: ContactBookClause = {
  feature: 'contact-book-v1',
  counters: [
    { counterId: 'counter:noodle-shop', subjectId: 'noodle-shop', deliveredToRole: '面馆经理' },
    { counterId: 'counter:grocery', subjectId: 'grocery', deliveredToRole: '小卖部老板' },
    { counterId: 'counter:inn', subjectId: 'inn', deliveredToRole: '旅馆老板' },
    { counterId: 'counter:tea-house', subjectId: 'tea-house', deliveredToRole: '茶馆老板' },
    { counterId: 'counter:repair-shop', subjectId: 'repair-shop', deliveredToRole: '修理匠' },
    { counterId: 'counter:school', subjectId: 'school', deliveredToRole: '教师' },
    { counterId: 'counter:town-hall', subjectId: 'town-hall', deliveredToRole: '公职' },
  ],
  newcomerCohortBps: 800,
};
