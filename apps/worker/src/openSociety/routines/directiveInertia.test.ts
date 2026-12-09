import { describe, expect, test } from 'vitest';
import type { DirectiveInertiaSpec } from '@aivilization/enterprise';
import {
  directiveBodyIntentInput,
  directiveOccurrenceFor,
  directiveWakeElasticity,
  dueDirectiveInertia,
  markDirectiveConsumed,
  type DirectiveInertia,
} from './directiveInertia';

const inertia = (overrides: Partial<DirectiveInertiaSpec> = {}): DirectiveInertia => ({
  version: 'employment-directive-v1',
  directiveId: 'd-1',
  memorandumId: 'directive-inertia:d-1',
  enterpriseId: 'e-1',
  workerId: 'r-worker',
  managerId: 'r-manager',
  occupation: 'chef',
  placeId: 'kitchen',
  from: 1_000,
  until: 2_000,
  ...overrides,
});

describe('directive inertia', () => {
  test('an occurrence is due only inside its written window', () => {
    expect(directiveOccurrenceFor(inertia(), 500)?.status).toBe('future');
    expect(directiveOccurrenceFor(inertia(), 1_500)?.status).toBe('due');
    expect(directiveOccurrenceFor(inertia(), 2_000)?.status).toBe('expired');
    expect(directiveOccurrenceFor(markDirectiveConsumed(inertia()), 1_500)).toBeUndefined();
  });

  test('the checkpoint compiles an ordinary body chain whose source is the directive', () => {
    const input = directiveBodyIntentInput(inertia());
    expect(input.origin).toEqual({
      kind: 'directive',
      directiveId: 'd-1',
      managerId: 'r-manager',
    });
    expect(input.validUntil).toBe(2_000);
    expect(input.legs).toHaveLength(2);
    expect(input.legs[0]).toMatchObject({ kind: 'go', to: 'kitchen' });
    expect(input.legs[1]).toMatchObject({
      kind: 'work',
      occupationName: 'chef',
      enterpriseId: 'e-1',
      until: 2_000,
    });
  });

  test('due occurrences are deterministic by start time then id', () => {
    const due = dueDirectiveInertia(
      [
        inertia({ directiveId: 'd-2', memorandumId: 'm-2' }),
        inertia({ directiveId: 'd-1', memorandumId: 'm-1', from: 900, until: 2_100 }),
        inertia({ directiveId: 'd-3', memorandumId: 'm-3', from: 5_000, until: 6_000 }),
      ],
      1_500,
    );
    expect(due.map((occurrence) => occurrence.inertia.directiveId)).toEqual(['d-1', 'd-2']);
  });

  test('wake elasticity: directing an organization wakes nobody, while poking it grows linearly', () => {
    const small = directiveWakeElasticity({ employees: 2, directives: 1 });
    const large = directiveWakeElasticity({ employees: 50, directives: 10 });
    expect(small.directiveWakes).toBe(0);
    expect(large.directiveWakes).toBe(0);
    expect(large.directiveWakesPerEmployee).toBe(0);
    expect(small.managerPerEmployeeBaselineWakes).toBe(2);
    expect(large.managerPerEmployeeBaselineWakes).toBe(500);
  });
});
