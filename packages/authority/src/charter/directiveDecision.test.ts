import { describe, expect, test } from 'vitest';
import type { DirectiveScope } from '../directiveScope';
import { checkDirectiveScope, type DirectiveScopeRequest } from './directiveDecision';

const scope = (): DirectiveScope => ({
  version: 'directive-scope-v1',
  occupations: ['chef'],
  shifts: [
    {
      weekdays: [1, 2, 3, 4, 5],
      startMinute: 540,
      endMinute: 840,
      locationIds: ['kitchen'],
    },
  ],
  maxOvertimeMs: 3_600_000,
  industryTags: ['food'],
});

const request = (overrides: Partial<DirectiveScopeRequest> = {}): DirectiveScopeRequest => ({
  occupation: 'chef',
  industryTag: 'food',
  weekday: 1,
  startMinute: 600,
  endMinute: 700,
  locationId: 'kitchen',
  overtimeMs: 0,
  ...overrides,
});

describe('directive scope check', () => {
  test('accepts a directive written exactly inside the scope', () => {
    expect(checkDirectiveScope(scope(), request())).toEqual({
      within: true,
      reason: 'within-scope',
    });
  });

  test('refuses each boundary with its own stable reason and accepts the neighbouring value', () => {
    const cases: readonly [DirectiveScopeRequest, Parameters<typeof checkDirectiveScope>[1]][] = [
      [request({ occupation: 'clerk' }), request({ occupation: 'chef' })],
      [request({ industryTag: 'retail' }), request({ industryTag: 'food' })],
      [request({ weekday: 7 }), request({ weekday: 1 })],
      [request({ startMinute: 480 }), request({ startMinute: 540 })],
      [request({ endMinute: 900 }), request({ endMinute: 840 })],
      [request({ locationId: 'street' }), request({ locationId: 'kitchen' })],
      [request({ overtimeMs: 3_600_001 }), request({ overtimeMs: 3_600_000 })],
    ];
    const reasons = [
      'occupation-outside-scope',
      'industry-outside-scope',
      'weekday-outside-scope',
      'hours-outside-scope',
      'hours-outside-scope',
      'location-outside-scope',
      'overtime-above-scope',
    ];
    cases.forEach(([outside, inside], index) => {
      expect(checkDirectiveScope(scope(), outside)).toEqual({
        within: false,
        reason: reasons[index],
      });
      expect(checkDirectiveScope(scope(), inside).within).toBe(true);
    });
  });

  test('an inverted window is an hours boundary, not a silent pass', () => {
    expect(checkDirectiveScope(scope(), request({ startMinute: 700, endMinute: 600 }))).toEqual({
      within: false,
      reason: 'hours-outside-scope',
    });
  });

  test('an unwritten scope never executes a directive', () => {
    expect(checkDirectiveScope(undefined, request())).toEqual({
      within: false,
      reason: 'scope-not-written',
    });
  });

  test('empty occupation and industry lists mean the contract names no bound there', () => {
    const broad: DirectiveScope = { ...scope(), occupations: [], industryTags: [] };
    expect(
      checkDirectiveScope(broad, request({ occupation: 'clerk', industryTag: 'retail' })),
    ).toMatchObject({ within: true });
  });
});
