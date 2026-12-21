import { execFileSync } from 'node:child_process';
import { RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE } from '../residentAgentPrompt';
import { countForkFiles, forkTownAt, type ForkAtCodeInfo } from '../forkAt';
import { integer, print, type OperatorCommand } from './command';

function codeInfo(): ForkAtCodeInfo {
  let commit: string | undefined;
  let dirty: boolean | undefined;
  try {
    commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    dirty = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim() !== '';
  } catch {
    // Outside a git checkout the fork still records the prompt version; commit stays absent.
  }
  return {
    ...(commit === undefined ? {} : { commit }),
    ...(dirty === undefined ? {} : { dirty }),
    promptVersion: RESIDENT_AGENT_PROMPT_VERSION_AI_NATIVE,
  };
}

/** `fork-at` — fork a stopped archive at an earlier simulated instant into a new archive. */
export const forkAtCommand: OperatorCommand = {
  name: 'fork-at',
  help: [
    '  fork-at --root SOURCE_ARCHIVE_COPY --out NEW_DIR --at-ms SIM_TIME',
    '          (archive-fork-at-v1: copies the manifest, the journal prefix up to the latest quiescent commit at',
    "          or before SIM_TIME and every resident's agent memory/traces before it into NEW_DIR; opens the new",
    '          town with current code, records source, instant, sequence and code revision in NEW_DIR/fork.json,',
    '          and writes NEW_DIR/migration.json: fields the current code cannot open or would normalize are',
    '          reported there, never silently repaired. The source archive is only read.)',
  ],
  run({ root, values }) {
    if (values.out === undefined) throw new Error('fork-at-requires-out');
    if (values['at-ms'] === undefined) throw new Error('fork-at-requires-at-ms');
    const atMs = integer(values['at-ms'], 0, Number.MAX_SAFE_INTEGER);
    const record = forkTownAt({
      sourceRoot: root,
      targetRoot: values.out,
      atMs,
      code: codeInfo(),
    });
    print({ ...record, files: countForkFiles(values.out) });
  },
};
