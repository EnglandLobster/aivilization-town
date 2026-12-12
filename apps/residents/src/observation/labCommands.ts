/**
 * The read-side lab commands, loaded lazily by the operator registry like `vitality`:
 * `diagnostics` (tool-diagnostics-v1) and `scorecard` (experiment-scorecard-v2). Both read a town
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
import { RESIDENT_COMMANDS } from '../cliCatalog';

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

const MUTATES = new Map(
  RESIDENT_COMMANDS.map((command) => [command.definition.name, command.definition.mutates]),
);
/** The labour sessions of a labour fact, at any depth (`session` objects with an id). */
function sessions(value: unknown, out: { id: string; elapsedMs: number }[]): void {
  if (Array.isArray(value)) for (const item of value) sessions(item, out);
  else if (isObject(value)) {
    const session = value.session;
    if (
      isObject(session) &&
      typeof session.id === 'string' &&
      typeof session.elapsedMs === 'number'
    )
      out.push({ id: session.id, elapsedMs: session.elapsedMs });
    for (const item of Object.values(value)) if (item !== session) sessions(item, out);
  }
}

/** The scorecard's inputs from one town directory. */
export function scorecardInputOf(root: string): ScorecardInput {
  const manifest = JSON.parse(
    readFileSync(join(root, 'manifest.json'), 'utf8'),
  ) as OpenSocietyManifest;
  const facts = readObservationFactsV2(root);
  const residents = new Set(manifest.residents.map((resident) => resident.id));
  const interventions: ScorecardInput['interventions'][number][] = [];
  const appointments = { attended: 0, missed: 0 };
  const loansIssued: { id: string; at: number }[] = [];
  const LOAN_TEMPLATES = new Set(['loan', 'secured-loan', 'mortgage', 'iou']);
  const dueSettlements: { contractId: string; at: number; paid: boolean }[] = [];
  let defaults = 0;
  let deaths = 0;
  const labor = { private: new Map<string, number>(), public: new Map<string, number>() };
  let courtFilings = 0;
  let orderDisputes = 0;
  const acts = { accepted: 0, refused: 0 };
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
    if (commit.result.ok && commit.capability === 'courts.file') courtFilings++;
    if (commit.result.ok && commit.capability === 'orders.dispute') orderDisputes++;
    if (residents.has(commit.actorId) && MUTATES.get(commit.capability) === true)
      acts[commit.result.ok ? 'accepted' : 'refused']++;
    // agreements-v1: an accepted loan, a money obligation met at its due instant or defaulted.
    for (const event of commit.agreementEvents ?? []) {
      if (
        event.type === 'AgreementChanged' &&
        event.change === 'accepted' &&
        LOAN_TEMPLATES.has(event.agreement.templateId ?? '')
      )
        loansIssued.push({ id: event.agreement.id, at: commit.at });
      else if (event.type === 'ObligationChanged' && event.obligation.content.kind === 'money') {
        if (event.change === 'fulfilled' && event.by === 'auto')
          dueSettlements.push({ contractId: event.obligation.id, at: commit.at, paid: true });
        else if (event.change === 'defaulted') {
          dueSettlements.push({ contractId: event.obligation.id, at: commit.at, paid: false });
          defaults++;
        }
      }
    }
    for (const event of commit.worldEvents ?? []) {
      const payload = event.payload as Record<string, unknown>;
      if (event.type === 'LoanIssued') loansIssued.push({ id: event.id, at: event.occurredAt });
      else if (event.type === 'LoanDefaulted') defaults++;
      else if (event.type === 'AgentDied') deaths++;
      else if (event.type === 'ResidentLaborCommitted' || event.type === 'PublicLaborCommitted') {
        const found: { id: string; elapsedMs: number }[] = [];
        sessions(payload, found);
        const book = event.type === 'ResidentLaborCommitted' ? labor.private : labor.public;
        for (const session of found)
          book.set(session.id, Math.max(book.get(session.id) ?? 0, session.elapsedMs));
      }
    }
  });
  const hours = (book: Map<string, number>) =>
    [...book.values()].reduce((sum, ms) => sum + ms, 0) / 3_600_000;
  const dayLengthMs = manifest.rhythm?.dayLengthMs ?? 86_400_000;
  const window = facts.stream.window;
  return {
    facts: facts.stream.facts,
    wealthStart: facts.context.wealth.start,
    wealthEnd: facts.context.wealth.end,
    dayLengthMs,
    windowStart: window.from,
    windowEnd: window.to,
    residentDays: (facts.context.population * Math.max(0, window.to - window.from)) / dayLengthMs,
    unattributedMoneyChanges: facts.context.unattributed.length,
    interventions: interventions.filter((entry) => entry.amount > 0),
    appointments,
    ledger: {
      loansIssued,
      dueSettlements,
      defaults,
      laborHours: { private: hours(labor.private), public: hours(labor.public) },
      courtFilings,
      orderDisputes,
      acts,
      founded: manifest.residents.length,
      deaths,
    },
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
