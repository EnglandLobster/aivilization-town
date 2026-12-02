import { resolveResidentListener } from './residentListener';
import { runResidentPartitionWorker } from './partitionWorker';
import { runResidentPartitionOpportunity } from './partitionRunner';
import type { ResidentPartitionConfiguration } from './partitionExecution';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  createTownManifest,
  TOWN_INFRASTRUCTURE,
  forEachCommittedRecord,
  isTownProfile,
  OPEN_SOCIETY_MAX_RESIDENTS,
  OpenSocietyRuntime,
  recoverOpenSocietyJournal,
  TOWN_DEFINITION_V0,
  createSocietyMetrics,
  planResidentRound,
  postRoundAdvanceMs,
  lastFinishedTurn,
  residentIds,
  residentSessionId,
  verifyOpenSocietyJournal,
} from '@aivilization/worker';
import type { OpenSocietyManifest } from '@aivilization/worker';
import { loadResidentCredentials, type ResidentCredentials } from './credentials';
import { syncSocietyReplica } from './replica';
import {
  createResidentDriver,
  describeResidentDriver,
  residentDriverDirectory,
  resolveResidentDriver,
  type ResidentDriverConfig,
} from './residentDriver';
import { residentReport, verifyResidentChain } from './report';
import { startResidentServer, record } from './server';
import { cityAppsVerificationTask, verifyCityAppsChain } from './cityAppsVerification';
import { MAX_RUN_CONCURRENCY, parseExperiment, runExperiment } from './experiment';
import { preflightOpenCode } from './openCodeExecutable';
import {
  formatTownDefinition,
  readTownDefinitionFile,
  readTownDirectoryDefinition,
} from './townDefinitionFile';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    root: { type: 'string', default: '.local/open-residents' },
    // Defaults applied by init: with --definition, absent means "what the definition says".
    count: { type: 'string' },
    definition: { type: 'string' },
    digest: { type: 'boolean' },
    districts: { type: 'string' },
    'residence-capacity': { type: 'string' },
    'open-residence': { type: 'boolean' },
    'immigration-max-per-day': { type: 'string' },
    'immigration-max-population': { type: 'string' },
    'resident-memory': { type: 'boolean' },
    'addressed-wake': { type: 'boolean' },
    'resident-products': { type: 'boolean' },
    vitality: { type: 'boolean' },
    'town-facilities': { type: 'boolean' },
    'public-payments': { type: 'boolean' },
    'public-offices': { type: 'boolean' },
    'open-labor': { type: 'boolean' },
    'outside-trader': { type: 'boolean' },
    'public-registries': { type: 'boolean' },
    'skilled-work': { type: 'boolean' },
    'market-street': { type: 'boolean' },
    'resident-provision': { type: 'boolean' },
    'resident-spending': { type: 'boolean' },
    transit: { type: 'boolean' },
    'public-services': { type: 'boolean' },
    logistics: { type: 'boolean' },
    courts: { type: 'boolean' },
    'town-archive': { type: 'boolean' },
    infrastructure: { type: 'boolean' },
    initialization: { type: 'string' },
    profile: { type: 'string' },
    source: { type: 'string' },
    'material-endowment': { type: 'string' },
    'partition-config': { type: 'string' },
    'source-credentials': { type: 'string' },
    pages: { type: 'string', default: '16' },
    'claim-id': { type: 'string' },
    'max-opportunities': { type: 'string' },
    'poll-ms': { type: 'string', default: '1000' },
    port: { type: 'string', default: '4320' },
    host: { type: 'string' },
    'advertise-host': { type: 'string' },
    'tls-key': { type: 'string' },
    'tls-cert': { type: 'string' },
    // Default: AIVILIZATION_LLM_MODEL for the agent driver, the pinned OpenCode model otherwise.
    model: { type: 'string' },
    driver: { type: 'string', default: 'agent' },
    endpoint: { type: 'string' },
    'town-reference': { type: 'string' },
    turns: { type: 'string', default: '4' },
    'target-opportunities': { type: 'string' },
    'max-outage-minutes': { type: 'string', default: '180' },
    'outage-backoff-ms': { type: 'string', default: '60000' },
    concurrency: { type: 'string', default: '1' },
    mode: { type: 'string', default: 'free' },
    actor: { type: 'string' },
    args: { type: 'string', default: '{}' },
    delta: { type: 'string', default: '300000' },
    timeout: { type: 'string', default: '180000' },
    // Default: the OpenCode release pinned by this package (see openCodeExecutable.ts).
    opencode: { type: 'string' },
    file: { type: 'string' },
    help: { type: 'boolean' },
  },
});
const root = resolve(values.root);
function integer(value: string, minimum: number, maximum: number): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum)
    throw new Error(`Expected integer in [${minimum}, ${maximum}]`);
  return parsed;
}
/** Both limits or neither: immigration is off unless the operator names its hard caps. */
function immigrationOption() {
  const perDay = values['immigration-max-per-day'];
  const population = values['immigration-max-population'];
  if (perDay === undefined && population === undefined) return {};
  if (perDay === undefined || population === undefined)
    throw new Error('immigration-requires-max-per-day-and-max-population');
  return {
    immigration: {
      maxArrivalsPerInterval: integer(perDay, 0, 9999),
      maxPopulation: integer(population, 1, 9999),
    },
  };
}
function print(value: unknown) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
const HELP = `Open Agent Society — one authoritative experimental town
  init    --root DIR --count 3 (1-2000; one district per 40 residents) --initialization settled|newcomers [--profile town-v1 (default) | town-interdependent-v1]
          [--definition FILE.json (found the town from a town definition, see definition below; absent is aivilization-v0.
          The definition decides what the town is; flags may only choose what it leaves open, and a contradiction is
          refused, never ignored: --count must equal an explicit population's residents (absent: their number, or 3 for a
          generated population); --districts and --residence-capacity need a replicated-districts layout;
          --initialization newcomers is refused for explicit residents; immigration needs a newcomer generator; transit
          needs two settlements. --profile and the feature flags below apply on top of any definition)]
          [--districts N (more districts than the count needs: room to grow)]
          [--residence-capacity N (registered places in each district's residential block, default 100; as low as the
          residents a district starts with, so that further housing must be built)]
          [--open-residence (premises-open-residence-v1: a building's controller may let anyone register residence
          there while it has room; such free places count as homes for newcomers)]
          [--immigration-max-per-day N --immigration-max-population N (resident-immigration-v1: newcomers arrive once a
          simulated day, at most min(N per day, vacant homes, max population - population); off unless both are given)]
          [--resident-memory (resident-memory-v1: context carries the resident's own notebook index, pages are read on demand)]
          [--addressed-wake (resident-addressed-wake-v1: a request addressed to a resident personally wakes them, paced like a direct message)]
          [--resident-products (resident-products-v1: residents define new products over existing goods; effects come only from the inputs)]
          [--vitality (resident-vitality-v1: hunger costs health, exhaustion and illness can reach 0, no free food, work needs health 20,
          a resident dies at health 0 and their cash and goods pass into estate custody)]
          [--town-facilities (town-facilities-v1: treatment, study and processing need a free station where you are, trade
          with the outside market needs a market place; resident buildings add stations and may post a use price)]
          [--public-payments (resident-public-payments-v1: an approved public decision may pay existing public money, from the
          treasury or one budget account, to a named resident, enterprise, common account or public account; whole or refused)]
          [--public-offices (public-offices-v1, turns on --public-payments too: the elected offices of the town definition's
          roster; the holder issues the actions their office lists alone and at once; residents can invalidate an act or remove a holder)]
          [--open-labor (open-labor-v1: no job or home is gated by housing tier or education; firms decide who stays,
          public openings fill in order of application, the same number of applications per day for everyone)]
          [--outside-trader (outside-market-trader-v1: the outside buys below and sells above spot by its spread, its prices drift back
          toward reference prices each day and seeded outside events shift one good for a few days; completed resident orders
          enter a public price record in city observe --view market)]
          [--public-registries (public-registries-v1: official registers of listed associations and of completed, cancelled or
          refunded orders and loan defaults; every wake carries the same signposts with counts of what is new since your
          last look; group messages are counted, not pushed, except those that @-mention you)]
          [--skilled-work (skilled-work-v1: a worker's education shortens production and gathering time and body effort:
          time x 0.5/(0.5+0.5*min(score,500)/500), so 1x at score 0, 0.83x at 100, 0.5x at 500; times learning by doing
          when that is on, never below 0.25x; nobody is refused work)]
          [--market-street (market-street-v1, turns on --public-registries too: an offer may name its place of sale and be
          served there, a meal eaten on site; the buyer of a completed order may review it once with their own words and
          1-5 stars, the seller may reply once; storefronts and reviews are listed by time, never scored or ranked)]
          [--resident-provision (resident-driven-provision-v1: no free food for a body in distress; public relief starts off
          and is a setting residents enact (set-relief: body measure, threshold, amount up to 50; the mayor's too with
          --public-offices), paid whole from the treasury at each daily boundary, lapsing when the treasury cannot pay)]
          [--resident-spending (resident-public-spending-v1: founded with a public budget that allocates nothing, so no
          seeded hourly spending; public money moves only by a budget residents enact (set-budget by vote, or the
          mayor's act with --public-offices), which runs every cadence until changed, or by a payment decision)]
          [--transit (town-transit-v1, needs two or more districts: a stop at each district's town square; every
          headway a departure with finite seats leaves each stop for any other, faster than walking; riders pay the
          fare and wait in real time; operating cost per departure paid from the infrastructure budget account, then
          the treasury, or the departure is cancelled and refunded; fare, headway, seats, speed and cost are a public
          setting (set-transit; the mayor's too with --public-offices), founded on the town definition's terms)]
          [--public-services (public-services-v1: the education account pays the public share of tuition and the healthcare
          account the public share of care, before the treasury; public wages are paid from the treasury as work happens and
          a session ends when public money runs out, the unpaid rest lapsing; a course falls back to self-pay for what public
          money cannot cover; public wages and the hospital's fee, public share and admissions per hour are bounded settings
          residents enact (set-services; the mayor's too with --public-offices))]
          [--logistics (town-logistics-v1: a pickup point at every place; send goods you carry, or from a stock you may
          withdraw from there, to a named resident's pickup point, standard or express, fee by distance and units to the
          treasury, daily capacity per tier; the parcel waits its holding period for collection, then goes back; an offer may be
          --delivery-mode shipped; terms are set by set-logistics (the mayor's too with --public-offices))]
          [--courts (town-courts-v1, turns on --public-offices too: a party to an order, deposit or payment request files a
          case for a fee to the treasury; an elected judge rules (divide the escrow, order a capped payment paid from what
          the payer has, or dismiss), executed at once and reversible like an office act; unruled cases lapse; the mayor
          or a direct proposal sets fee, payment cap, pending limit and docket capacity)]
          [--town-archive (town-archive-v1, turns on --public-registries too: town history list, the public history
          newest first (elections, office acts, decisions and reversals, rulings, arrivals and deaths, enterprises,
          associations, shops), one line per committed fact, with a signpost count)]
          [--infrastructure (all of the town's infrastructure at once: --transit, --logistics, --public-services,
          --courts and --town-archive, with what they turn on (--public-offices, --public-registries); transit needs two
          or more districts)]
  serve   --root DIR --port 4320 [--partition-config FILE] [--host HOST --advertise-host NAME --tls-key FILE --tls-cert FILE] (observer and authenticated API)
  run     --root DIR --turns 4 --mode free|verification|apps-verification [--driver agent|opencode] [--model MODEL] [--concurrency N]
          --driver agent (default): the native resident agent calls an OpenAI-compatible endpoint in this process;
          needs --model or AIVILIZATION_LLM_MODEL, --endpoint URL or AIVILIZATION_LLM_ENDPOINT, and AIVILIZATION_LLM_API_KEY
          (optional AIVILIZATION_LLM_MAX_ATTEMPTS, AIVILIZATION_LLM_TIMEOUT_MS); each resident keeps one continuing
          conversation (agent/<id>/conversation.json); a wake adds only the time, why, and what changed; past
          AIVILIZATION_RESIDENT_COMPACT_TOKENS (default 64000) prompt tokens the resident writes a handoff and the next
          wake opens a new conversation; a wake reaching AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS (default 112000) is closed
          [--town-reference on|off] (or AIVILIZATION_TOWN_REFERENCE; default on): lead each conversation with the town's
          stable facts (town-reference-v1); off only to compare runs without it
          --driver opencode: one OpenCode process per resident slot (about 550 MB each) [--opencode EXECUTABLE]
          free mode: --concurrency N (default 1, at most ${MAX_RUN_CONCURRENCY}): residents due at the same simulated time act
          in parallel, N at a time
          free mode: [--target-opportunities N (run until the town has N opportunities in which a resident acted; resumable)]
          free mode: a provider failure before any call hands the opportunity back and is retried after a wait
          (--outage-backoff-ms 60000, doubling up to 15 minutes); gives up after --max-outage-minutes 180
  call CAPABILITY --root DIR --actor ID --args '{...}'
  advance --root DIR --delta MILLISECONDS
  partition-daemon --root COMPUTE_DIR --source URL --source-credentials FILE [--max-opportunities N] [--poll-ms 1000] [--driver ...]
  partition-run --root COMPUTE_DIR --source URL --source-credentials FILE [--claim-id ID] [--driver ...] (one assigned opportunity)
  replicate --root REPLICA_DIR --source URL --source-credentials FILE [--pages 16] (trusted operator only)
  recover-journal --root DIR          (offline explicit tail recovery, preserves original bytes)
  verify-journal --root DIR           (offline full replay from genesis: hash chain, index, snapshots, state)
  report  --root DIR
  definition show v0 [--digest]       (print the built-in aivilization-v0 definition as JSON: the starting point for a new one)
  definition show --root DIR [--digest] (the definition a town records, verified as on open; aivilization-v0 when it records
                                      none; reads manifest.json only, safe while the town runs)
  definition check FILE               (validate a definition file without founding a town)
          --digest, and check, print id@digest (sha256 of the definition's canonical JSON) instead of the JSON
  metrics --root DIR                  (read-only emergence metrics from the journal; safe while a town runs)
  experiment --file FILE              (open-society-experiment-v1: init/check arms, pin settings, run all arms to the target)
  verify  --root DIR                  (reevaluate durable chain evidence without calling a model)
  register-construction-site --root DIR --args JSON (explicit operator geometry migration with sourceId)
init creates a town; replicate creates or resumes a read replica. Other commands open an existing town. Stop serve before using another writer command.
Credentials live in DIR/credentials.json; never put them into prompts or URLs.
run saves report.json, report.md, and per-resident driver evidence (agent/<id>/<turn>.json or opencode/...).
`;

function verificationTask(runtime: OpenSocietyRuntime, actorId: string): string {
  if (lastFinishedTurn(runtime.state, actorId) !== undefined)
    return '链路验收模式（不是自然涌现研究）：这是再次唤醒。请查询实际地点/活动，检索自己的经历和认知，读取收到的消息或已知公共文档，依据真实证据更新一条自己的认知，并向另一位居民发送简短真实反馈。可继续自己想做的事，最后使用等待工具交接。不得声称没有工具证据的结果。';
  const others = residentIds(runtime.state).filter((id) => id !== actorId);
  return `链路验收模式（不是自然涌现研究）：请用真实工具验证完整链路。先自主发现所需能力并观察世界；检索个人经历；创建一条自己的目标或认识；查询已有公共信息空间，若没有合适空间可创建允许大家投稿的公共空间，并写一篇你自己的文档（内容由你决定）；通过消息告知一位居民 ${others.join(' / ')} 这份文档的位置；发起前往一个可达地点的真实移动并确认工具返回的行程状态；最后使用等待工具等待到达并留下摘要。已有消息可阅读、回应。具体想法、地点和文字由你决定。动作失败时根据实际错误修正，不伪造成功。`;
}

function advance(runtime: OpenSocietyRuntime, deltaMs: number) {
  const result = runtime.advanceTime(deltaMs, randomUUID());
  if (!result.ok) throw new Error(result.error);
}

/**
 * Free-mode scheduling with simultaneity: every resident due at the current simulated time (up to
 * `concurrency`) acts in parallel; each capability call still commits atomically in arrival order.
 * The clock advances only after the whole round has finished, so no decision races time. Who is
 * due and when is decided by `planResidentRound` (shared with the daemon and partitions); with a
 * wake grid, more due residents than slots are served in successive rounds at the same instant.
 *
 * Provider outages: a turn that fails before the resident made any call is handed back (the
 * resident keeps their wake time and reason) and retried. When every turn in a round failed that
 * way, the run waits in wall-clock time with exponential backoff; the retried round is the probe.
 * It gives up once the outage has lasted longer than `maxOutageMs`.
 */
async function runConcurrentRounds(input: {
  readonly runtime: OpenSocietyRuntime;
  readonly driver: ResidentDriverConfig;
  readonly endpoint: string;
  readonly credentials: ResidentCredentials;
  /** Turns to start in this invocation, or a town-wide target of acted opportunities. */
  readonly limit: { readonly turns: number } | { readonly targetOpportunities: number };
  readonly timeout: number;
  readonly concurrency: number;
  readonly backoffBaseMs: number;
  readonly maxOutageMs: number;
}) {
  const { runtime } = input;
  let started = 0;
  // Opportunities in which a resident actually acted: finished turns that were not handed back.
  let acted = 'turns' in input.limit ? 0 : runtime.state.actedOpportunities;
  let outageSince: number | undefined;
  let failedRounds = 0;
  const remaining = () =>
    'turns' in input.limit ? input.limit.turns - started : input.limit.targetOpportunities - acted;
  while (remaining() > 0) {
    const plan = planResidentRound(
      runtime.state,
      runtime.manifest.policy,
      Math.min(input.concurrency, remaining()),
    );
    if (plan.kind === 'idle') {
      print({ status: 'idle', simulationTime: runtime.state.world.clock.now });
      return;
    }
    if (plan.kind === 'advance') {
      advance(runtime, plan.deltaMs);
      continue;
    }
    const round = plan.actorIds.map((actorId) => {
      const sessionId = residentSessionId(runtime.state, actorId);
      const turn = runtime.beginTurn(actorId);
      const driver = createResidentDriver(input.driver, {
        // A newcomer who arrived during this run gets their token before their first turn.
        connection: { endpoint: input.endpoint, token: input.credentials.issue(actorId) },
        directory: residentDriverDirectory(root, input.driver.kind, actorId),
        ...(sessionId === undefined ? {} : { sessionId }),
      });
      print({
        opportunity: ++started,
        actorId,
        turnId: turn.id,
        model: input.driver.model,
        mode: values.mode,
        concurrency: input.concurrency,
        due: plan.due,
        simulationTime: runtime.state.world.clock.now,
        status: 'running',
      });
      return { actorId, turn, driver, context: runtime.context(actorId) };
    });
    const results = await Promise.all(
      round.map(async ({ actorId, turn, driver, context }) => {
        let result: Awaited<ReturnType<typeof driver.run>>;
        try {
          result = await driver.run({
            actorId,
            turnId: turn.id,
            context,
            signal: AbortSignal.timeout(input.timeout),
            invoke: (request) => Promise.resolve(runtime.invoke(actorId, request)),
          });
        } catch (error) {
          result = {
            status: 'provider-error',
            summary: error instanceof Error ? error.message : 'driver-failed',
          };
        }
        const finished = runtime.finishTurn(actorId, {
          ...result,
          ...(result.status === 'provider-error' ? { requeue: true as const } : {}),
        });
        print({
          actorId,
          turnId: finished.id,
          calls: finished.calls,
          status: result.status,
          ...(finished.requeued ? { requeued: true } : {}),
          summary: result.summary,
        });
        return finished;
      }),
    );
    acted += results.filter((turn) => !turn.requeued).length;
    const cadence = postRoundAdvanceMs(runtime.manifest.policy);
    if (cadence !== undefined) advance(runtime, cadence);
    if (!results.every((turn) => turn.requeued)) {
      outageSince = undefined;
      failedRounds = 0;
      continue;
    }
    // Nobody could act this round: the provider is down. Wait, then retry the same opportunities.
    outageSince ??= Date.now();
    if (Date.now() - outageSince >= input.maxOutageMs) {
      print({ status: 'provider-outage', since: new Date(outageSince).toISOString() });
      process.exitCode = 1;
      return;
    }
    const waitMs = Math.min(input.backoffBaseMs * 2 ** failedRounds++, 900_000);
    print({ status: 'provider-unavailable', retryInMs: waitMs, failedRounds });
    await new Promise((resolveWait) => setTimeout(resolveWait, waitMs));
  }
}

async function main() {
  const command = positionals[0];
  if (values.help || command === undefined) {
    process.stdout.write(HELP);
    return;
  }
  if (
    ![
      'init',
      'serve',
      'run',
      'experiment',
      'call',
      'advance',
      'report',
      'metrics',
      'recover-journal',
      'verify-journal',
      'replicate',
      'partition-run',
      'partition-daemon',
      'verify',
      'register-construction-site',
      'definition',
    ].includes(command)
  )
    throw new Error('unknown-command');
  if (!['free', 'verification', 'apps-verification'].includes(values.mode))
    throw new Error('invalid-mode');
  if (
    values.initialization !== undefined &&
    !['settled', 'newcomers'].includes(values.initialization)
  )
    throw new Error('invalid-initialization');
  if (values.digest && command !== 'definition')
    throw new Error('digest-option-requires-definition');
  if (values.profile !== undefined && (command !== 'init' || !isTownProfile(values.profile)))
    throw new Error('invalid-or-conflicting-initialization-profile');
  if (
    command !== 'init' &&
    [
      'count',
      'initialization',
      'definition',
      'districts',
      'residence-capacity',
      'open-residence',
      'immigration-max-per-day',
      'immigration-max-population',
      'resident-memory',
      'addressed-wake',
      'resident-products',
      'vitality',
      'town-facilities',
      'public-payments',
      'public-offices',
      'open-labor',
      'outside-trader',
      'public-registries',
      'skilled-work',
      'market-street',
      'resident-provision',
      'resident-spending',
      'transit',
      'public-services',
      'logistics',
      'courts',
      'town-archive',
      'infrastructure',
    ].some((key) => values[key as keyof typeof values] !== undefined)
  )
    throw new Error('town-shape-options-require-init');
  if (
    (values.host || values['advertise-host'] || values['tls-key'] || values['tls-cert']) &&
    command !== 'serve'
  )
    throw Error('listener-options-require-serve');
  if (!!values['tls-key'] !== !!values['tls-cert']) throw Error('tls-key-and-cert-required');
  const listenerOptions = {
    ...(values.host ? { host: values.host } : {}),
    ...(values['advertise-host'] ? { advertiseHost: values['advertise-host'] } : {}),
    ...(values['tls-key'] && values['tls-cert']
      ? {
          tls: {
            key: readFileSync(resolve(values['tls-key'])),
            cert: readFileSync(resolve(values['tls-cert'])),
          },
        }
      : {}),
  };
  if (command === 'serve') resolveResidentListener(listenerOptions);
  if (values['partition-config'] && command !== 'serve')
    throw Error('partition-config-requires-serve');
  // Resolve the driver before opening the town or claiming anyone's opportunity.
  const driver = ['run', 'partition-run', 'partition-daemon'].includes(command)
    ? resolveResidentDriver({
        driver: values.driver,
        model: values.model,
        endpoint: values.endpoint,
        opencode: values.opencode,
        townReference: values['town-reference'],
      })
    : undefined;
  if (command === 'partition-run' || command === 'partition-daemon') {
    if (!values.source || !values['source-credentials']) throw Error('partition-source-required');
    const credentials = record(
      JSON.parse(readFileSync(resolve(values['source-credentials']), 'utf8')),
    );
    if (typeof credentials.partitionToken !== 'string' || !credentials.partitionToken)
      throw Error('invalid-partition-credentials');
    const controller = new AbortController();
    const stop = () => controller.abort('partition-worker-stopped');
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    try {
      const options = {
        connection: { endpoint: values.source, token: credentials.partitionToken },
        directory: root,
        driver: driver!,
        signal: controller.signal,
        timeoutMs: integer(values.timeout, 1000, 600000),
      };
      const result =
        command === 'partition-run'
          ? await runResidentPartitionOpportunity({
              ...options,
              claimId: values['claim-id'] ?? randomUUID(),
            })
          : await runResidentPartitionWorker({
              ...options,
              pollMs: integer(values['poll-ms'], 100, 60000),
              ...(values['max-opportunities']
                ? { maxOpportunities: integer(values['max-opportunities'], 1, 1000000) }
                : {}),
              onProgress: print,
            });
      print(result);
      if (result.status === 'provider-error') process.exitCode = 1;
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
    return;
  }
  if (command === 'replicate') {
    if (!values.source || !values['source-credentials']) throw Error('replication-source-required');
    const credentials = record(
      JSON.parse(readFileSync(resolve(values['source-credentials']), 'utf8')),
    );
    if (typeof credentials.admin !== 'string' || !credentials.admin)
      throw Error('invalid-source-credentials');
    print(
      await syncSocietyReplica({
        root,
        endpoint: values.source,
        token: credentials.admin,
        maxPages: integer(values.pages, 1, 1024),
      }),
    );
    return;
  }
  if (command === 'recover-journal') {
    print(recoverOpenSocietyJournal(root));
    return;
  }
  if (command === 'verify-journal') {
    print(verifyOpenSocietyJournal(root));
    return;
  }
  if (command === 'experiment') {
    if (values.file === undefined) throw new Error('experiment-file-required');
    const definition = parseExperiment(
      JSON.parse(readFileSync(resolve(values.file), 'utf8')) as unknown,
    );
    const results = await runExperiment(definition, resolve(process.argv[1]!), print);
    print({ experiment: definition.name, results });
    if (results.some((result) => result.exitCode !== 0)) process.exitCode = 1;
    return;
  }
  if (command === 'metrics') {
    // Reads committed lines only; takes no writer lock and never changes the town.
    const manifest = JSON.parse(
      readFileSync(join(root, 'manifest.json'), 'utf8'),
    ) as OpenSocietyManifest;
    const metrics = createSocietyMetrics(manifest);
    // An incomplete tail written by a live writer is not yet a fact; reading stops before it.
    forEachCommittedRecord(root, (commit) => metrics.add(commit));
    print(metrics.result());
    return;
  }
  if (command === 'definition') {
    const [, action, argument, extra] = positionals;
    if (action === 'show' && (argument === undefined || argument === 'v0') && extra === undefined) {
      const definition = argument === 'v0' ? TOWN_DEFINITION_V0 : readTownDirectoryDefinition(root);
      process.stdout.write(formatTownDefinition(definition, values.digest === true));
      return;
    }
    if (action === 'check' && argument !== undefined && extra === undefined) {
      process.stdout.write(formatTownDefinition(readTownDefinitionFile(resolve(argument)), true));
      return;
    }
    throw new Error(
      'definition-usage: definition show v0 [--digest] | definition show --root DIR [--digest] | definition check FILE',
    );
  }
  // Parsed before founding; founding refuses flags that contradict it.
  const definition =
    command === 'init' && values.definition !== undefined
      ? readTownDefinitionFile(resolve(values.definition))
      : undefined;
  const runtime = new OpenSocietyRuntime(
    root,
    command === 'init'
      ? createTownManifest({
          ...(isTownProfile(values.profile) ? { profile: values.profile } : {}),
          ...(definition === undefined
            ? {
                count: integer(values.count ?? '3', 1, OPEN_SOCIETY_MAX_RESIDENTS),
                initialization: (values.initialization ?? 'settled') as 'settled' | 'newcomers',
              }
            : {
                definition,
                ...(values.count === undefined
                  ? {}
                  : { count: integer(values.count, 1, OPEN_SOCIETY_MAX_RESIDENTS) }),
                ...(values.initialization === undefined
                  ? {}
                  : { initialization: values.initialization as 'settled' | 'newcomers' }),
              }),
          ...(values.districts === undefined
            ? {}
            : { districts: integer(values.districts, 1, 50) }),
          ...(values['residence-capacity'] === undefined
            ? {}
            : { residenceCapacity: integer(values['residence-capacity'], 1, 9999) }),
          ...(values['open-residence'] ? { openResidence: true } : {}),
          ...immigrationOption(),
          ...(values['resident-memory'] ? { residentMemory: true } : {}),
          ...(values['addressed-wake'] ? { addressedWake: true } : {}),
          ...(values['resident-products'] ? { residentProducts: true } : {}),
          ...(values.vitality ? { vitality: true } : {}),
          ...(values['town-facilities'] ? { townFacilities: true } : {}),
          ...(values['public-payments'] ? { publicPayments: true } : {}),
          ...(values['public-offices'] ? { publicPayments: true, publicOffices: true } : {}),
          ...(values['open-labor'] ? { openLabor: true } : {}),
          ...(values['outside-trader'] ? { outsideTrader: true } : {}),
          ...(values['public-registries'] ? { publicRegistries: true } : {}),
          ...(values['skilled-work'] ? { skilledWork: true } : {}),
          ...(values['market-street'] ? { publicRegistries: true, marketStreet: true } : {}),
          ...(values['resident-provision'] ? { residentProvision: true } : {}),
          ...(values['resident-spending'] ? { residentSpending: true } : {}),
          ...(values.transit ? { transit: true } : {}),
          ...(values['public-services'] ? { publicServices: true } : {}),
          ...(values.logistics ? { logistics: true } : {}),
          ...(values.courts ? { publicPayments: true, publicOffices: true, courts: true } : {}),
          ...(values['town-archive'] ? { publicRegistries: true, townArchive: true } : {}),
          // The umbrella: every infrastructure policy and the flags they imply, nothing else.
          ...(values.infrastructure ? TOWN_INFRASTRUCTURE : {}),
        })
      : undefined,
  );
  try {
    const credentials = loadResidentCredentials(root, residentIds(runtime.state));
    if (command === 'init') {
      print({
        root,
        residents: runtime.manifest.residents.map((resident) => resident.id),
        schema: runtime.manifest.schemaVersion,
        profile: runtime.manifest.provenance.runProfile ?? null,
        ...(runtime.manifest.provenance.townDefinition === undefined
          ? {}
          : { townDefinition: runtime.manifest.provenance.townDefinition }),
      });
      return;
    }
    if (command === 'register-construction-site') {
      const site = record(JSON.parse(values.args));
      if (
        Object.keys(site).sort().join(',') !==
          'accessTravelMs,id,parentLocationId,sourceId,usableFloorArea' ||
        typeof site.id !== 'string' ||
        typeof site.parentLocationId !== 'string' ||
        typeof site.sourceId !== 'string' ||
        typeof site.usableFloorArea !== 'number' ||
        typeof site.accessTravelMs !== 'number'
      )
        throw Error('invalid-construction-site-extension');
      print(
        runtime.registerConstructionSite({
          id: site.id,
          parentLocationId: site.parentLocationId,
          sourceId: site.sourceId,
          usableFloorArea: site.usableFloorArea,
          accessTravelMs: site.accessTravelMs,
        }),
      );
      return;
    }
    if (command === 'serve') {
      const server = await startResidentServer(
        runtime,
        credentials,
        integer(values.port, 0, 65535),
        {
          ...listenerOptions,
          ...(values['partition-config']
            ? {
                partitions: JSON.parse(
                  readFileSync(resolve(values['partition-config']), 'utf8'),
                ) as ResidentPartitionConfiguration,
              }
            : {}),
        },
      );
      print({ observer: server.url, credentialsFile: join(root, 'credentials.json') });
      await new Promise<void>((done) => {
        process.once('SIGINT', done);
        process.once('SIGTERM', done);
      });
      await server.close();
      return;
    }
    if (command === 'report') {
      print(residentReport(runtime));
      return;
    }
    if (command === 'verify') {
      const verification =
        values.mode === 'apps-verification'
          ? verifyCityAppsChain(runtime)
          : verifyResidentChain(runtime);
      writeFileSync(join(root, 'verification.json'), JSON.stringify(verification, null, 2), {
        mode: 0o600,
      });
      print(verification);
      if (!verification.passed) process.exitCode = 1;
      return;
    }
    if (command === 'advance') {
      const result = runtime.advanceTime(integer(values.delta, 1, 86_400_000), randomUUID());
      print(result);
      if (!result.ok) process.exitCode = 1;
      return;
    }
    if (command === 'call') {
      if (values.actor === undefined || positionals[1] === undefined)
        throw new Error('actor-and-capability-required');
      runtime.beginTurn(values.actor, 'manual-cli');
      const result = runtime.invoke(values.actor, {
        name: positionals[1],
        arguments: record(JSON.parse(values.args) as unknown),
        requestId: randomUUID(),
      });
      runtime.finishTurn(values.actor, { summary: 'Manual CLI opportunity.' });
      print(result);
      if (!result.ok) process.exitCode = 1;
      return;
    }
    // Refuse an incompatible driver before taking anyone's opportunity.
    const config = driver!;
    print({
      ...describeResidentDriver(config),
      ...(config.kind === 'opencode' ? { opencode: preflightOpenCode(config.executable) } : {}),
    });
    const server = await startResidentServer(runtime, credentials);
    try {
      const turnCount = integer(values.turns, 1, 1000);
      const timeout = integer(values.timeout, 1000, 600_000);
      const concurrency = integer(values.concurrency, 1, MAX_RUN_CONCURRENCY);
      if (concurrency > 1 && values.mode !== 'free')
        throw new Error('concurrency-is-only-for-free-mode');
      if (values['target-opportunities'] !== undefined && values.mode !== 'free')
        throw new Error('target-opportunities-is-only-for-free-mode');
      if (values.mode === 'free') {
        await runConcurrentRounds({
          runtime,
          driver: config,
          endpoint: server.url,
          credentials,
          limit:
            values['target-opportunities'] === undefined
              ? { turns: turnCount }
              : {
                  targetOpportunities: integer(values['target-opportunities'], 1, 1_000_000),
                },
          timeout,
          concurrency,
          backoffBaseMs: integer(values['outage-backoff-ms'], 1, 900_000),
          maxOutageMs: integer(values['max-outage-minutes'], 0, 10_080) * 60_000,
        });
      }
      // Verification modes keep their explicitly ordered sequential orchestration.
      for (let index = 0; values.mode !== 'free' && index < turnCount; index++) {
        const plan = planResidentRound(runtime.state, runtime.manifest.policy, 1);
        if (plan.kind === 'idle') break;
        if (plan.kind === 'advance') {
          advance(runtime, plan.deltaMs);
          index--;
          continue;
        }
        const actorId = plan.actorIds[0]!;
        const sessionId = residentSessionId(runtime.state, actorId);
        const turn = runtime.beginTurn(actorId);
        const resident = createResidentDriver(config, {
          connection: { endpoint: server.url, token: credentials.issue(actorId) },
          directory: residentDriverDirectory(root, config.kind, actorId),
          ...(sessionId === undefined ? {} : { sessionId }),
          ...(values.mode === 'verification' ? { task: verificationTask(runtime, actorId) } : {}),
          ...(values.mode === 'apps-verification'
            ? { task: cityAppsVerificationTask(runtime, actorId) }
            : {}),
        });
        print({
          opportunity: index + 1,
          actorId,
          turnId: turn.id,
          model: config.model,
          mode: values.mode,
          simulationTime: runtime.state.world.clock.now,
          status: 'running',
        });
        try {
          const result = await resident.run({
            actorId,
            turnId: turn.id,
            context: runtime.context(actorId),
            signal: AbortSignal.timeout(timeout),
            invoke: (request) => Promise.resolve(runtime.invoke(actorId, request)),
          });
          const finished = runtime.finishTurn(actorId, result);
          print({
            actorId,
            turnId: finished.id,
            calls: finished.calls,
            status: result.status,
            summary: result.summary,
          });
          let cadence = postRoundAdvanceMs(runtime.manifest.policy) ?? 0;
          // Verification explicitly advances to a pending arrival after each population round.
          // This is test orchestration, not a hidden instruction or citizen decision.
          if (
            values.mode === 'verification' &&
            (index + 1) % Object.keys(runtime.state.residents).length === 0
          ) {
            const arrivals = Object.values(runtime.state.world.activityTimeByAgent)
              .map((activity) => activity.availableAt)
              .filter((at) => at > runtime.state.world.clock.now);
            if (arrivals.length > 0)
              cadence = Math.max(cadence, Math.min(...arrivals) - runtime.state.world.clock.now);
          }
          if (cadence > 0) advance(runtime, Math.min(cadence, 86_400_000));
          if (result.status === 'provider-error') {
            process.exitCode = 1;
            break;
          }
        } catch (error) {
          if (!runtime.journal.lookup(actorId, `${turn.id}-finished`))
            runtime.finishTurn(actorId, {
              status: 'provider-error',
              summary: error instanceof Error ? error.message : 'driver-failed',
            });
          throw error;
        }
      }
    } finally {
      await server.close();
      mkdirSync(root, { recursive: true, mode: 0o700 });
      const report = residentReport(runtime);
      if (values.mode === 'verification' || values.mode === 'apps-verification') {
        const verification =
          values.mode === 'verification'
            ? verifyResidentChain(runtime)
            : verifyCityAppsChain(runtime);
        writeFileSync(join(root, 'verification.json'), JSON.stringify(verification, null, 2), {
          mode: 0o600,
        });
        print(verification);
        if (!verification.passed) process.exitCode = 1;
      }
      writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
      writeFileSync(
        join(root, 'report.md'),
        `# Resident experiment\n\nMode: ${values.mode}\n\nModel: ${config.model} (driver ${config.kind})\n\nSimulation time: ${report.simulationTime}\n\nJournal commits: ${report.revision}\n\n` +
          report.turns
            .map(
              (turn) =>
                `## ${turn.actorId} / ${turn.id}\n\n${turn.status}; ${turn.calls} capability calls.\n\n${turn.summary}\n`,
            )
            .join('\n') +
          `\nDetailed authority evidence: report.json and journal.jsonl. Provider evidence: ${config.kind}/<resident>/<turn>.json. Verification mode is prompted integration testing, not evidence of spontaneous emergence.\n`,
        { mode: 0o600 },
      );
      print({
        report: join(root, 'report.json'),
        observerCommand: `pnpm residents serve --root ${root}`,
      });
    }
  } finally {
    runtime.close();
  }
}
main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'resident-command-failed'}\n`);
  process.exitCode = 1;
});
