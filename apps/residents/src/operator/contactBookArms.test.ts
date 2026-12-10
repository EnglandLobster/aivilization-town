import { describe, expect, test } from 'vitest';
import { foundingManifest } from './founding';
import type { OperatorValues } from './options';

const values = (extra: Record<string, unknown>) =>
  ({ count: '150', seed: 'arms', profile: 'county-v2b', ...extra }) as unknown as OperatorValues;

describe('init --profile county-v2b contact-book arms', () => {
  test('the default and --contact-book found the treatment; --no-contact-book the control', () => {
    const treatment = foundingManifest(values({ 'contact-book': true }));
    const control = foundingManifest(values({ 'no-contact-book': true }));
    expect(foundingManifest(values({})).townDefinition?.id).toBe(treatment.townDefinition?.id);
    expect(treatment.enabledW2bFeatures).toContain('contact-book-v1');
    expect(control.enabledW2bFeatures).not.toContain('contact-book-v1');
    expect(control.townDefinition?.id).toBe(`${treatment.townDefinition?.id}:no-contact-book`);
    // Everything but the contact clauses is the same town.
    expect(control.initialWorld).toEqual(treatment.initialWorld);
    expect(control.residents).toEqual(treatment.residents);
  });

  test('the flags are refused together or on another profile', () => {
    expect(() =>
      foundingManifest(values({ 'contact-book': true, 'no-contact-book': true })),
    ).toThrow('contact-book-and-no-contact-book-conflict');
    expect(() =>
      foundingManifest(values({ profile: 'county-v2', 'no-contact-book': true })),
    ).toThrow('contact-book-option-requires-county-v2b');
  });
});
