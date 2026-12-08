import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  AIVILIZATION_EXPERIMENTAL_FEATURE_SPECS,
  FEATURE_POLICY_VERSIONS,
} from './experimentalFeatures';

/**
 * One spec row drives CLI parsing, manifest declaration and the policies factory, so the row's
 * names are derived from its key, never chosen freely, and every switch is documented where an
 * operator configures a deployment.
 */
const runtimeEnvExample = readFileSync(
  new URL('../../../deploy/systemd/runtime.env.example', import.meta.url),
  'utf8',
);
const kebab = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

test('each experimental feature row is uniquely named from its key and documented', () => {
  const keys = AIVILIZATION_EXPERIMENTAL_FEATURE_SPECS.map((spec) => spec.key);
  expect(new Set(keys).size).toBe(keys.length);
  for (const spec of AIVILIZATION_EXPERIMENTAL_FEATURE_SPECS) {
    expect(spec.cliFlag, spec.key).toBe(`--${kebab(spec.key)}`);
    expect(spec.envVar, spec.key).toBe(
      `AIVILIZATION_${kebab(spec.key).replace(/-/g, '_').toUpperCase()}`,
    );
    expect(spec.policyVersion, spec.key).toMatch(/-v\d+$/);
    expect(spec.policyVersion, spec.key).toBe(FEATURE_POLICY_VERSIONS[spec.key]);
    expect(runtimeEnvExample, `${spec.envVar} is missing from runtime.env.example`).toContain(
      spec.envVar,
    );
  }
});
