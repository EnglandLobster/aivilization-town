import { recoverOpenSocietyJournal } from '@aivilization/worker';
import { print, type OperatorCommand } from './command';

/**
 * `recover-journal` — offline, explicit tail recovery under the exclusive writer lock; the original
 * bytes and digest are preserved before the tail is processed. Normal starts never repair.
 */
export const recoverJournalCommand: OperatorCommand = {
  name: 'recover-journal',
  help: [
    '  recover-journal --root DIR          (offline explicit tail recovery, preserves original bytes)',
  ],
  run({ root }) {
    print(recoverOpenSocietyJournal(root));
  },
};
