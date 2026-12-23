/**
 * A real town under the coordinator (W5.F, RFC W5 D1, §4 纪元循环): an `OpenSocietyRuntime` behind
 * the coordinator's four verbs plus the barrier reading. The handle drives the town's clock, hands
 * it its mail and reads what it committed; it never invokes a resident's operation (CA4).
 *
 * `runUntil` advances the clock to exactly the instant (one `system` advance; due cadences, plans
 * and bodies settle inside it, as in any town). A caller that drives residents passes `drive`: it
 * runs every wake due before the instant (continuous free mode stops there, never beyond), and the
 * handle then closes the remaining gap with one advance.
 *
 * The barrier reading reports the town's inter-town boundary only. Money: M0 now and at founding,
 * and as `world` the part of the M0 change that no town counterparty explains (ports, the monetary
 * authority, trunk freight and fares, which are all paid to the world); so CV1 holds exactly when
 * the money that left the towns for escrow and travel equals the ledger's custody. Goods: each
 * traded commodity's net inter-town movement (arrived − dispatched), so CV2 holds exactly when that
 * net plus the ledger's transit is zero across the civilization; a town's own production,
 * consumption and port trade stay in its own material identities. CV3 reads the trade sidecar's
 * per-counterparty flows directly.
 */
import type { CivEnvelope } from '@aivilization/sim-core';
import { civPopulationOf, readInterTownTradeState } from '@aivilization/world';
import type { OpenSocietyRuntime } from '../openSociety/runtime';
import type { CivTownHandle, CivTownReading } from './epochLoop';

/** The money in a piece of mail about somebody. */
const remittedCents = (kind: string, mail: Readonly<Record<string, unknown>>): number =>
  kind === 'people.money' ? Number(mail['amountCents']) : 0;

export type CivTownDrive = (runtime: OpenSocietyRuntime, untilMs: number) => Promise<void>;

export function openSocietyTownHandle(input: {
  readonly townId: string;
  readonly runtime: OpenSocietyRuntime;
  readonly drive?: CivTownDrive;
  /** Called after each envelope this town committed (the resident CLI moves a migrant's files). */
  readonly onReceived?: (envelope: CivEnvelope) => void;
}): CivTownHandle {
  const { townId, runtime } = input;
  let advances = 0;
  // Migration cash and money sent to people crossing this town's boundary, accumulated from its own commits.
  let scanned = 0;
  let migrationNetCents = 0;
  const scanMigration = () => {
    const revision = runtime.state.revision;
    if (revision <= scanned) return;
    for (const commit of runtime.journal.readCommits(scanned + 1, revision - scanned))
      for (const event of commit.worldEvents ?? []) {
        if (event.type === 'ResidentDepartedForTown')
          migrationNetCents -= event.payload.journey.cashCents;
        if (event.type === 'ResidentArrivedFromTown')
          migrationNetCents += event.payload.journey.cashCents;
        if (event.type === 'TownMailSent')
          migrationNetCents -= remittedCents(
            event.payload.envelope.kind,
            event.payload.envelope.payload,
          );
        if (event.type === 'TownMailCame')
          migrationNetCents += remittedCents(event.payload.kind, event.payload.mail);
      }
    scanned = revision;
  };
  const advanceTo = (at: number) => {
    if (at < runtime.state.world.clock.now) throw new Error(`civ:clock-past:${townId}`);
    while (runtime.state.world.clock.now < at) {
      const before = runtime.state.world.clock.now;
      const delta = at - before;
      const result = runtime.advanceTime(delta, `civ-advance-${townId}-${at}-${++advances}`);
      if (!result.ok) throw new Error(`civ:advance-failed:${townId}:${result.error ?? 'unknown'}`);
      if (runtime.state.world.clock.now <= before)
        throw new Error(`civ:advance-stalled:${townId}:${before}:${at}`);
    }
  };
  const opening = runtime.manifest.initialWorld;
  return {
    townId,
    async runUntil(at) {
      if (at <= runtime.state.world.clock.now) return;
      if (input.drive !== undefined) await input.drive(runtime, at);
      advanceTo(at);
    },
    receive(envelopes: readonly CivEnvelope[]) {
      return runtime.receiveFederationEnvelopes(envelopes).map((result, index) => {
        if (!result.ok) return { ok: false, reason: result.error ?? 'refused' };
        input.onReceived?.(envelopes[index]!);
        return { ok: true };
      });
    },
    committedOutbox(since) {
      return runtime.committedOutbox(since);
    },
    reading(): CivTownReading {
      scanMigration();
      const world = runtime.state.world;
      const flows = readInterTownTradeState(world)?.flows ?? {};
      let tradeNetCents = 0;
      const goodsNet = new Map<string, number>();
      const addGoods = (commodity: string, quantity: number) =>
        goodsNet.set(commodity, (goodsNet.get(commodity) ?? 0) + quantity);
      for (const flow of Object.values(flows)) {
        tradeNetCents += flow.settlementsCents + flow.refundsCents - flow.escrowPaidCents;
        for (const [commodity, quantity] of Object.entries(flow.arrived))
          addGoods(commodity, quantity);
        for (const [commodity, quantity] of Object.entries(flow.dispatched))
          addGoods(commodity, -quantity);
      }
      const m0Cents = world.moneySupply;
      const openingM0Cents = opening.moneySupply;
      const population = civPopulationOf(world);
      const bop = runtime.state.outsideBop?.lifetime;
      const externalTradeVolumeCents =
        bop === undefined
          ? 0
          : bop.exportInflowCents +
            bop.visitorSpendInflowCents +
            bop.rescueSpendInflowCents +
            bop.publicWorksOutflowCents +
            bop.portImportOutflowCents +
            bop.onlineImportOutflowCents +
            bop.housingImportOutflowCents;
      return {
        checkpoint: {
          worldSequence: runtime.state.worldSequence,
          chainHead: runtime.journal.headHash,
          present: population.present.length,
          sojourning: population.sojourning.length,
        },
        money: {
          townId,
          m0Cents,
          openingM0Cents,
          worldNetCents: m0Cents - openingM0Cents - tradeNetCents - migrationNetCents,
        },
        goods: [...goodsNet]
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([commodity, net]) => ({
            townId,
            commodity,
            stock: net,
            openingStock: 0,
            localNet: 0,
          })),
        bilateral: Object.entries(flows)
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([counterparty, flow]) => ({ townId, counterparty, ...flow })),
        externalTradeVolumeCents,
      };
    },
  };
}
