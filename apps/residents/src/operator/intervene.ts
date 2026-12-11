import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { print, type OperatorCommand } from './command';
import { openOperatorRuntime } from './runtime';

/** `intervene` — an operator's outside windfall on one arm (counterfactual-lab-v1). */
export const interveneCommand: OperatorCommand = {
  name: 'intervene',
  help: [
    '  intervene --root ARM --id NAME --draw-seed SEED --share 0.2 --amount 5000',
    '          (counterfactual-lab-v1: pays AMOUNT from the outside account external:counterfactual-intervention to a',
    '          seeded SHARE of the living residents, recorded as a balance-of-payments transfer; run it on a fork,',
    '          never on the control arm; the commit and ARM/intervention-NAME.json list the treated and the control)',
  ],
  run({ root, values }) {
    const id = values.id;
    const seed = values['draw-seed'];
    if (id === undefined || seed === undefined)
      throw new Error('intervene-requires-id-and-draw-seed');
    const share = Number(values.share ?? '');
    const amount = Number(values.amount ?? '');
    const { runtime } = openOperatorRuntime(root);
    try {
      const result = runtime.postIntervention({ interventionId: id, seed, share, amount });
      if (result.ok)
        writeFileSync(
          join(root, `intervention-${id}.json`),
          `${JSON.stringify(result.data, null, 2)}\n`,
          { mode: 0o600 },
        );
      print(result);
      if (!result.ok) process.exitCode = 1;
    } finally {
      runtime.close();
    }
  },
};
