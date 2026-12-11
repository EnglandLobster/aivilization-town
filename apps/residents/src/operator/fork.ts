import { forkTown } from '../counterfactualFork';
import { print, type OperatorCommand } from './command';

/** `fork` — copies a stopped town at its last commit into a new arm (counterfactual-lab-v1). */
export const forkCommand: OperatorCommand = {
  name: 'fork',
  help: [
    '  fork    --root SOURCE --out NEW_DIR   (counterfactual-lab-v1: the stopped town, byte for byte, as a new arm;',
    '          the source is only read and its SHA-256 listing is checked unchanged; NEW_DIR/fork.json records the',
    '          source digest, revision and head hash)',
  ],
  run({ root, values }) {
    if (values.out === undefined) throw new Error('fork-requires-out');
    print(forkTown(root, values.out));
  },
};
