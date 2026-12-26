import { OpenSocietyRuntime } from '@aivilization/worker';
import { print, type OperatorCommand } from './command';

/** Turns the custom of ordinary households up or down in a stopped town. */
export const tapCommand: OperatorCommand = {
  name: 'tap',
  help: [
    '  tap     --root DIR --to 0.5         (a stopped town, or one of several: how much of what ordinary households need',
    '          they look for with residents first, 0 to 1. At 0 they do without them, and the town still grows)',
  ],
  run({ values, root }) {
    const tap = Number(values.to);
    if (values.to === undefined || !(tap >= 0 && tap <= 1))
      throw new Error('tap needs --to N, from 0 to 1');
    const runtime = new OpenSocietyRuntime(root);
    try {
      runtime.setSettlementTap(tap);
      print({ tap });
    } finally {
      runtime.close();
    }
  },
};
