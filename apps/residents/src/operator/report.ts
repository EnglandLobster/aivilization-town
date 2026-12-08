import { residentReport } from '../report';
import { print, type OperatorCommand } from './command';
import { openOperatorRuntime } from './runtime';

/** `report` — the run's report.json equivalent for the town as it stands. */
export const reportCommand: OperatorCommand = {
  name: 'report',
  help: ['  report  --root DIR'],
  run({ root }) {
    const { runtime } = openOperatorRuntime(root);
    try {
      print(residentReport(runtime));
    } finally {
      runtime.close();
    }
  },
};
