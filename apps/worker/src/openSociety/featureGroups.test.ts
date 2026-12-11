import { expect, test } from 'vitest';
import { FEATURE_OPERATIONS } from './featureCommandTool';
import { FEATURE_GROUPS, featureGateOf, featureGroupOf } from './featureGroups';

test('every mechanism operation is in exactly one tree group; gates are read off descriptions', () => {
  for (const operation of FEATURE_OPERATIONS) {
    const exact = FEATURE_GROUPS.filter((group) => group.members.includes(operation.name));
    expect(featureGroupOf(operation.name), operation.name).toBeDefined();
    expect(exact.length, operation.name).toBeLessThanOrEqual(1);
  }
  expect(featureGateOf('As a bank officer, post the rates.')).toEqual({
    kind: 'bank-officer',
    label: '商业银行行长或高管',
  });
  expect(featureGateOf('Read the custody accounts.')).toBeUndefined();
});
