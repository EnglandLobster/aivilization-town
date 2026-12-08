import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifyCityAppsChain } from '../cityAppsVerification';
import { verifyResidentChain } from '../report';
import { print, type OperatorCommand } from './command';
import { openOperatorRuntime } from './runtime';

/** `verify` — reevaluates durable chain evidence without calling a model. */
export const verifyCommand: OperatorCommand = {
  name: 'verify',
  help: [
    '  verify  --root DIR                  (reevaluate durable chain evidence without calling a model)',
  ],
  run({ root, values }) {
    const { runtime } = openOperatorRuntime(root);
    try {
      const verification =
        values.mode === 'apps-verification'
          ? verifyCityAppsChain(runtime)
          : verifyResidentChain(runtime);
      writeFileSync(join(root, 'verification.json'), JSON.stringify(verification, null, 2), {
        mode: 0o600,
      });
      print(verification);
      if (!verification.passed) process.exitCode = 1;
    } finally {
      runtime.close();
    }
  },
};
