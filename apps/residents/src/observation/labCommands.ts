/**
 * The read-side lab commands, loaded lazily by the operator registry like `vitality`:
 * `diagnostics` (tool-diagnostics-v1) and `scorecard` (experiment-scorecard-v1). Both read a town
 * directory as evidence, never take the writer lock and write only to `--out`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  enabledFeatureOperations,
  forEachCommittedRecord,
  INTERVENTION_CAPABILITY,
  manifestEnabledFeatures,
  type OpenSocietyManifest,
} from '@aivilization/worker';
import { readObservationFactsV2 } from '@aivilization/worker/observation';
import type { OperatorCommandContext } from '../operator/command';
import { readToolDiagnostics, toolDiagnosticsDigest } from './toolDiagnostics';
import { computeScorecard, type ScorecardInput } from './scorecard';

const emit = (context: OperatorCommandContext, payload: unknown) => {
  const text = `${JSON.stringify(payload, null, 2)}\n`;
  if (context.values.out !== undefined) writeFileSync(context.values.out, text);
  process.stdout.write(text);
};

export function runDiagnostics(context: OperatorCommandContext): void {
  const report = readToolDiagnostics(context.root);
  emit(context, { contract: report.version, digest: toolDiagnosticsDigest(report), report });
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const ids = (value: unknown) =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];

/** The scorecard's inputs from one town directory. */
export function scorecardInputOf(root: string): ScorecardInput {
  const manifest = JSON.parse(
    readFileSync(join(root, 'manifest.json'), 'utf8'),
  ) as OpenSocietyManifest;
  const facts = readObservationFactsV2(root);
  const interventions: ScorecardInput['interventions'][number][] = [];
  const appointments = { attended: 0, missed: 0 };
  forEachCommittedRecord(root, (commit) => {
    const data = commit.result.data;
    if (commit.capability === INTERVENTION_CAPABILITY && isObject(data))
      interventions.push({
        at: typeof data.at === 'number' ? data.at : commit.at,
        amount: typeof data.amount === 'number' ? data.amount : 0,
        treated: ids(data.treated),
        control: ids(data.control),
      });
    if (commit.capability === 'appointment.settled' && isObject(data)) {
      appointments.attended += ids(data.attended).length;
      appointments.missed += ids(data.missed).length;
    }
  });
  return {
    facts: facts.stream.facts,
    wealthEnd: facts.context.wealth.end,
    dayLengthMs: manifest.rhythm?.dayLengthMs ?? 86_400_000,
    windowEnd: facts.stream.window.to,
    interventions: interventions.filter((entry) => entry.amount > 0),
    appointments,
    enabledOperations: enabledFeatureOperations(manifestEnabledFeatures(manifest)).map(
      (operation) => operation.name,
    ),
    diagnostics: readToolDiagnostics(root),
  };
}

export function runScorecard(context: OperatorCommandContext): void {
  const scorecard = computeScorecard(scorecardInputOf(context.root));
  emit(context, { contract: scorecard.version, scorecard });
}
