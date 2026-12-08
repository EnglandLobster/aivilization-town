import { verifyOpenSocietyJournal } from '@aivilization/worker';
import { print, type OperatorCommand } from './command';

/** `verify-journal` — offline full replay from genesis: hash chain, index, snapshots, state. */
export const verifyJournalCommand: OperatorCommand = {
  name: 'verify-journal',
  help: [
    '  verify-journal --root DIR           (offline full replay from genesis: hash chain, index, snapshots, state)',
  ],
  run({ root }) {
    print(verifyOpenSocietyJournal(root));
  },
};
