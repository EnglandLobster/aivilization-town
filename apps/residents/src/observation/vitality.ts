/**
 * `vitality --root DIR [--root DIR2 ...] [--out FILE]` — the offline operator command.
 *
 * The command lives on the read side: it builds the neutral fact stream with the worker ACL, the
 * brain ledger from traces, composes `society-metrics-v2`'s resident-driven share, and hands the
 * lot to the pure `vitality-v1` library. It never opens the town for writing, never takes the
 * writer lock and never touches a resident context. The operator registry imports this module
 * lazily so the analysis is not in the resident runtime's module graph.
 *
 * Output is one content-addressed envelope:
 *
 *   { contract: "vitality-cli-v1", kind: "single" | "comparison", digest, report }
 *
 * One root gives a `vitality-v1` report (fourteen signs); two or more different seeds give a
 * `vitality-v1` comparison report. `--out` writes the same bytes to a file.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  createSocietyMetrics,
  forEachCommittedRecord,
  type OpenSocietyManifest,
} from '@aivilization/worker';
import {
  computeVitalityComparison,
  computeVitalityReport,
  readObservationFactsV2,
  vitalityComparisonDigest,
  vitalityReportDigest,
  type VitalityInput,
  type VitalityReport,
} from '@aivilization/worker/observation';
import type { OperatorCommandContext } from '../operator/command';
import { readBrainLedger } from './brainLedger';

export const VITALITY_CLI_VERSION = 'vitality-cli-v1';

function readManifest(root: string): OpenSocietyManifest {
  return JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')) as OpenSocietyManifest;
}

/** The read-only inputs one root produces; exported for the integration test and D1 reuse. */
export function buildVitalityInput(root: string): VitalityInput {
  const manifest = readManifest(root);
  // v2 carries every v1 fact unchanged plus the W1 families and the folded process output; a town
  // with no process-output fact still has no `localProduction`, so sign 7 stays honest.
  const facts = readObservationFactsV2(root);
  const brain = readBrainLedger(root);
  const dayLengthMs = manifest.rhythm?.dayLengthMs ?? 86_400_000;
  const span = facts.stream.window.to - facts.stream.window.from;
  const simulatedDays = dayLengthMs > 0 ? span / dayLengthMs : 0;
  const metrics = createSocietyMetrics(manifest);
  forEachCommittedRecord(root, (commit) => metrics.add(commit));
  const economy = metrics.result().economy;
  const inflow = economy.inflow;
  // A resident's own money coming back is not income: the same rule society-metrics-v2 uses.
  const totalInflow = Object.entries(inflow)
    .filter(([kind]) => kind !== 'returned')
    .reduce((total, [, value]) => total + value, 0);
  const fromResidents = inflow.fromResidents ?? 0;
  const definitionId = facts.stream.source.definitionId;
  const definitionDigest = facts.stream.source.definitionDigest;
  const drivers = brain.sources.drivers;
  const models = brain.sources.models;
  return {
    source: {
      townId: facts.stream.source.simulationId,
      seed: facts.stream.source.seed,
      manifestDigest: facts.stream.source.manifestDigest,
      ...(definitionId === undefined ? {} : { definitionId }),
      ...(definitionDigest === undefined ? {} : { definitionDigest }),
      simulationTime: facts.stream.window.to,
      residentDays: facts.context.population * simulatedDays,
      ...(drivers.length === 0 ? {} : { driver: drivers.join('+') }),
      ...(models.length === 0 ? {} : { model: models.join('+') }),
    },
    window: facts.stream.window,
    facts: facts.stream,
    currency: facts.context.currency,
    population: facts.context.population,
    dayLengthMs,
    simulatedDays,
    evidence: 'script',
    brain,
    ...(totalInflow > 0
      ? {
          residentDriven: {
            share: economy.interdependence,
            totalInflow,
            fromResidents,
          },
        }
      : {}),
    wealth: facts.context.wealth,
    householdMoney: {
      debits:
        facts.context.moneyFlow.sectors.find((sector) => sector.sector === 'household')?.outflow ??
        0,
      averageLiquidBalance:
        (facts.context.liquidity.start.reduce((total, point) => total + point.netWorth, 0) +
          facts.context.liquidity.end.reduce((total, point) => total + point.netWorth, 0)) /
        2,
      idleBalances: facts.context.liquidity.end,
    },
    employment: facts.context.employment,
    residentialLocationIds: facts.context.residentialLocationIds,
    ...(facts.context.localProduction === undefined
      ? {}
      : { localProduction: facts.context.localProduction }),
  };
}

/** The command's work, separated from its lazy registration. */
export function runVitality(context: OperatorCommandContext): void {
  const roots = context.roots.map((root) => resolve(root));
  if (roots.length === 0) throw new Error('root-required');
  const reports: VitalityReport[] = roots.map((root) =>
    computeVitalityReport(buildVitalityInput(root)),
  );
  let payload: Record<string, unknown>;
  if (reports.length === 1) {
    payload = {
      contract: VITALITY_CLI_VERSION,
      kind: 'single',
      digest: vitalityReportDigest(reports[0]!),
      report: reports[0]!,
    };
  } else {
    const comparison = computeVitalityComparison(reports);
    payload = {
      contract: VITALITY_CLI_VERSION,
      kind: 'comparison',
      digest: vitalityComparisonDigest(comparison),
      report: comparison,
    };
  }
  const text = `${JSON.stringify(payload, null, 2)}\n`;
  if (context.values.out !== undefined) writeFileSync(context.values.out, text);
  process.stdout.write(text);
}
