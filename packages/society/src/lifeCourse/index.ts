/**
 * `life-course-v2` mechanism modules (Track P).
 *
 * The frozen contract stays in `./contract`; this barrel adds the pure laws (aging, birth,
 * guardianship, retirement, population) and the event-sourced state. The package barrel imports
 * this directory through `../lifeCourse.ts`, so `@aivilization/society` exposes one contract and
 * one set of mechanisms.
 */
export * from './contract';
export * from './aging';
export * from './birth';
export * from './guardianship';
export * from './population';
export * from './retirement';
export * from './state';
