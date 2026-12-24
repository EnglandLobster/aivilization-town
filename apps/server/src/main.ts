import { runSocietyObserveCli } from './societyObserveCli';

void runSocietyObserveCli(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exitCode = 1;
});
