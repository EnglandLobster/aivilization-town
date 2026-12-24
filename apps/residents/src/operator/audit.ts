import { auditTown } from '@aivilization/worker';
import { print, type OperatorCommand } from './command';
import { openOperatorRuntime } from './runtime';

/** A stopped town looked over: its money to the cent, and the replay from its first commit. */
export function auditAt(root: string) {
  const { runtime } = openOperatorRuntime(root);
  try {
    return {
      simulationTime: runtime.state.world.clock.now,
      commits: runtime.state.revision,
      faults: auditTown(runtime, root),
    };
  } finally {
    runtime.close();
  }
}

/** `audit`: exits 1 when anything does not hold. */
export const auditCommand: OperatorCommand = {
  name: 'audit',
  help: [
    '  audit   --root DIR                  (a stopped town: accounts to the cent, every flow over the boundary named,',
    '          replay from the first commit; exits 1 on a fault. Several towns with their ledger: civ verify)',
  ],
  run({ root }) {
    const report = auditAt(root);
    print(report);
    if (report.faults.length > 0) process.exitCode = 1;
  },
};
