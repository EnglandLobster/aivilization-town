/**
 * Regression (W2a county soak §6.9): the refusal of `production create` without a stock of one's
 * own here named `stocks_deposit`, a function that is not in the native agent's tools array. The
 * refusal now names the capability, which the `town` tree resolves, in both command forms.
 */
import { expect, test } from 'vitest';
import { residentCliResult } from './cliResult';
import { operationNamed } from './townCommandTree';

const refusal = {
  ok: false,
  error:
    'no-own-stock-here: deposit the inputs into your stock at county-noodle-shop first; stocks.deposit without an id makes it (the deposit operation of the stocks group)',
};

test('the no-own-stock refusal names a capability the town tree resolves', () => {
  for (const form of ['function', 'command-line'] as const) {
    const shown = JSON.stringify(residentCliResult('production.create', refusal, form));
    expect(shown).not.toContain('stocks_deposit');
    expect(shown).toContain('stocks.deposit');
  }
  expect(operationNamed('stocks.deposit')?.path).toBe('stocks deposit');
});
