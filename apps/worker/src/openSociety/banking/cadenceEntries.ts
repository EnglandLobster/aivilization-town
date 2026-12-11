/**
 * W4 block Ⅰ's cadence entries and advance (RFC W4 §6 节拍).
 *
 * Seven entries, frozen by id and order. The registry (`w4Cadences.ts`) concatenates this file with
 * block Ⅱ's and never changes. The advance settles day by day: at each midnight in `(from, now]`
 * the daily entries run in entry order (interest with carried remainders, term maturity, window
 * maturity with seizure and the supervisor's filing, pledge default facts), and at a month boundary
 * the monthly ones follow (the sheet, the premium, the capital reading that files on a trigger,
 * the run-off division of a closed bank). An accepted resolution whose auction window ended is paid
 * out at the first midnight after the window. Each step's facts are applied before the next step
 * reads, so one long advance and its day-by-day segments produce the same facts at the same
 * instants. An entry runs only when live cadences and its own key are on.
 */
import {
  applyWorldEvent,
  bankInterestFact,
  bankResolutionCadenceFacts,
  bankResolutionFilingFacts,
  bankResolutionTriggerOfBank,
  bankSheetFacts,
  depositInsurancePremiumFacts,
  eventBuilder,
  liquidityMaturityFacts,
  midnightsBetween,
  openResolutionOf,
  pledgeDefaultFacts,
  termMaturityFacts,
  w4BankingStateOf,
  BANK_MONTH_MS,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import type { W4BlockCadenceAdvance, W4CadenceEntry } from '../w4CadenceTypes';

export const W4_BANKING_CADENCE_ENTRIES = [
  {
    id: 'bank-interest-day-end',
    block: 'banking',
    feature: 'local-commercial-bank-v1',
    period: 'day',
    boundary: 'midnight',
    description:
      'Accrue deposit and loan interest daily with carried remainders; capitalise monthly.',
    implemented: true,
  },
  {
    id: 'term-deposit-maturity',
    block: 'banking',
    feature: 'local-commercial-bank-v1',
    period: 'day',
    boundary: 'midnight',
    description: 'Turn a matured term deposit back into a demand deposit.',
    implemented: true,
  },
  {
    id: 'liquidity-window-maturity',
    block: 'banking',
    feature: 'bank-liquidity-v1',
    period: 'day',
    boundary: 'midnight',
    description:
      'Collect a due window draw; if unpaid, seize the collateral and file a resolution in the same commit.',
    implemented: true,
  },
  {
    id: 'pledge-default-day-end',
    block: 'banking',
    feature: 'pledge-enforcement-v1',
    period: 'day',
    boundary: 'midnight',
    description: 'Record a pledge default fact only; enforcement is the secured party’s act.',
    implemented: true,
  },
  {
    id: 'bank-sheet-month-end',
    block: 'banking',
    feature: 'local-commercial-bank-v1',
    period: 'month',
    boundary: 'month-start',
    description: 'Publish last month’s balance-sheet summary (one month late).',
    implemented: true,
  },
  {
    id: 'deposit-insurance-premium-month-end',
    block: 'banking',
    feature: 'deposit-insurance-v1',
    period: 'month',
    boundary: 'month-start',
    description: 'Pay the monthly premium on insured deposits to the outside fund.',
    implemented: true,
  },
  {
    id: 'bank-capital-month-end',
    block: 'banking',
    feature: 'local-commercial-bank-v1',
    period: 'month',
    boundary: 'month-start',
    description:
      'Measure CAR; below the resolution line or with negative equity the upper supervisor files.',
    implemented: true,
  },
] as const satisfies readonly W4CadenceEntry[];

/**
 * Block Ⅰ's advance: the facts of `(from, now]`, settled midnight by midnight. Facts carry their own
 * instants; sequences continue the committed world sequence in push order.
 */
export const advanceW4BankingCadences: W4BlockCadenceAdvance = (input) => {
  const banking = input.manifest.townDefinition?.w4?.banking;
  if (banking === undefined) return [];
  const enabled = new Set<string>(input.manifest.enabledW4Features ?? []);
  const on = (key: string) => enabled.has(key);
  const banksOn = on('local-commercial-bank-v1') && banking.bank !== undefined;
  const events: WorldEvent[] = [];
  let world: WorldProjection = input.state.world;
  const emittedDefaults = new Set<string>();
  /** Run one step against the current world and apply its facts before the next step. */
  const step = (
    id: string,
    at: number,
    fill: (builder: ReturnType<typeof eventBuilder>) => void,
  ) => {
    const builder = eventBuilder({
      id: `${input.requestId}:${id}:${at}`,
      simulationId: input.manifest.simulationId,
      issuedAt: at,
      actorId: 'system',
      nextSequence: input.state.worldSequence + 1 + events.length,
    });
    fill(builder);
    for (const event of builder.events) {
      world = applyWorldEvent(world, event);
      events.push(event);
    }
  };
  for (const midnight of midnightsBetween(input.from, input.now)) {
    if (banksOn)
      step('bank-interest-day-end', midnight, (builder) => {
        const banks = w4BankingStateOf(world).banks;
        for (const bankId of Object.keys(banks).sort()) {
          const bank = banks[bankId]!;
          if (bank.status !== 'active') continue;
          const fact = bankInterestFact(bank, midnight);
          if (fact !== undefined) builder.push('BankInterestAccrued', fact, midnight);
        }
      });
    if (banksOn)
      step('term-deposit-maturity', midnight, (builder) => {
        termMaturityFacts(world, builder, midnight);
      });
    if (on('bank-liquidity-v1') && banking.liquidity !== undefined)
      step('liquidity-window-maturity', midnight, (builder) => {
        const seized = liquidityMaturityFacts(world, builder, {
          now: midnight,
          commandId: `${input.requestId}:window`,
        });
        const resolution = banking.bankResolution;
        if (!on('bank-resolution-v1') || resolution === undefined) return;
        for (const entry of seized) {
          if (openResolutionOf(world, entry.bankId) !== undefined) continue;
          bankResolutionFilingFacts(world, builder, {
            resolutionId: `resolution:${entry.facilityId}`,
            bankId: entry.bankId,
            trigger: 'liquidity-window-default',
            factRefs: [`liquidity-seizure:${entry.facilityId}`],
            terms: resolution,
            at: entry.at,
          });
        }
      });
    if (on('pledge-enforcement-v1') && banking.pledgeEnforcement !== undefined)
      step('pledge-default-day-end', midnight, (builder) => {
        const loans = input.state.w1?.loans;
        if (loans === undefined) return;
        const pending = {
          ...loans,
          loans: Object.fromEntries(
            Object.entries(loans.loans).filter(([contractId]) => !emittedDefaults.has(contractId)),
          ),
        };
        const before = builder.events.length;
        pledgeDefaultFacts(builder, { loans: pending, now: midnight });
        for (const event of builder.events.slice(before))
          emittedDefaults.add((event.payload as { readonly contractId: string }).contractId);
      });
    if (midnight % BANK_MONTH_MS === 0) {
      if (banksOn)
        step('bank-sheet-month-end', midnight, (builder) => {
          bankSheetFacts(world, builder, midnight, {
            ...(banking.regulator === undefined ? {} : { regulator: banking.regulator }),
            ...(banking.depositInsurance === undefined
              ? {}
              : { coverageLimitCents: banking.depositInsurance.coverageLimitCents }),
          });
        });
      if (on('deposit-insurance-v1') && banking.depositInsurance !== undefined)
        step('deposit-insurance-premium-month-end', midnight, (builder) => {
          depositInsurancePremiumFacts(world, builder, {
            boundary: midnight,
            terms: banking.depositInsurance!,
            commandId: `${input.requestId}:premium`,
          });
        });
      if (banksOn && banking.regulator !== undefined)
        step('bank-capital-month-end', midnight, (builder) => {
          const resolution = banking.bankResolution;
          if (!on('bank-resolution-v1') || resolution === undefined) return;
          const banks = w4BankingStateOf(world).banks;
          for (const bankId of Object.keys(banks).sort()) {
            const bank = banks[bankId]!;
            if (bank.status !== 'active' || openResolutionOf(world, bankId) !== undefined) continue;
            const trigger = bankResolutionTriggerOfBank(bank, banking.regulator!);
            if (trigger === undefined) continue;
            bankResolutionFilingFacts(world, builder, {
              resolutionId: `resolution:${bankId}:${midnight}`,
              bankId,
              trigger,
              factRefs: [`bank-sheet:${bankId}:${midnight}`],
              terms: resolution,
              at: midnight,
            });
          }
        });
    }
    const resolution = banking.bankResolution;
    if (banksOn && on('bank-resolution-v1') && resolution !== undefined)
      step('bank-resolution-progress', midnight, (builder) => {
        bankResolutionCadenceFacts(world, builder, {
          now: midnight,
          commandId: `${input.requestId}:resolution`,
          terms: resolution,
          ...(on('deposit-insurance-v1') && banking.depositInsurance !== undefined
            ? { insurance: banking.depositInsurance }
            : {}),
          command: {
            id: `${input.requestId}:resolution:${midnight}`,
            simulationId: input.manifest.simulationId,
            issuedAt: midnight,
            actorId: 'system',
            nextSequence: input.state.worldSequence + 1 + events.length,
          },
          runOff: midnight % BANK_MONTH_MS === 0,
        });
      });
  }
  return events;
};
