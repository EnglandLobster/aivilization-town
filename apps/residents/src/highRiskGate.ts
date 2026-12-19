/**
 * Memory architecture phase 2, lane B: supply the counterparty's necessary facts once, before a
 * high-risk action commits, only when this request did not carry them (design §4 "仅在漏掉对手时补一次").
 *
 * The gate sits at the one seam every tool call passes before it reaches the town: the request
 * the harness parsed (a direct function, a `town` command, a gen2 tool, a nested `feature_invoke`)
 * is asked about once, read-only (`POST /memory/action-check`); the town resolves it exactly as it
 * would run it (menu handle, app act, gen2 routing) and says whether it is one of the four guarded
 * decisions, whom it binds the resident to, and the necessary facts about each of them.
 *
 * - Delivered means rendered in full in THIS request: the layout's marks on the unchanged message
 *   objects sent (`necessaryDeliveryMarksOf`). Nothing is remembered across wakes; no field diff.
 * - A gap the wake has not yet supplied for that person: the call is not run ("没有执行。" and the
 *   missing lines, no world effect), and the person is marked supplied for this wake. The
 *   resident's next model output that asks again runs through the ordinary executor, whatever the
 *   action, with every world check as before.
 * - Calls of the same model output were made before the resident saw any receipt: the same person
 *   is supplied once (a later call's further lines are merged into that receipt) and every other
 *   guarded call involving them in the batch answers "本批未执行，见同批回执". Nothing is retried.
 * - A call the actor plainly cannot make for the party it names (authority revoked) is not held:
 *   the world's own hard refusal answers it, and no fact is read for it.
 * - A failed check never blocks: the call runs as it would without the gate.
 */
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import type { ChatMessage } from '@aivilization/llm';
import {
  HIGH_RISK_ACTION_CHECK_VERSION,
  necessaryDeliveryCovers,
  necessaryDeliveryMarksOf,
  type HighRiskActionCheck,
  type HighRiskDecisionType,
  type NecessaryDeliveryMark,
  type NecessaryFactItem,
} from '@aivilization/memory';
import type { ResidentAgentInvoke } from './residentAgentTools';
import { townRequest, type TownConnection } from './townConnection';

/** Loads the town's read-only check of one parsed call. */
export type HighRiskActionCheckLoader = (request: OpenToolRequest) => Promise<HighRiskActionCheck>;

/**
 * Calls that can resolve to a guarded action. Everything else (looking, talking, buying from a
 * shop by name, settling an obligation) never costs a check.
 */
const CANDIDATES: ReadonlySet<string> = new Set([
  'agreements.propose',
  'agreements.respond',
  'payments.transfer',
  'world.join_enterprise',
  'feature.invoke',
  'affordances.do',
  'city.act',
  'ai.propose',
  'ai.respond',
  'ai.pay',
  'ai.business',
  'ai.property',
  'ai.bank',
]);

/** POST /memory/action-check for the connection's own resident. */
export async function fetchHighRiskActionCheck(
  connection: TownConnection,
  request: OpenToolRequest,
  dailyIncomeCents?: number,
): Promise<HighRiskActionCheck> {
  const value = (await townRequest(connection, '/memory/action-check', {
    name: request.name,
    arguments: request.arguments,
    ...(request.seenLines === undefined ? {} : { seenLines: request.seenLines }),
    ...(dailyIncomeCents === undefined ? {} : { dailyIncomeCents }),
  })) as Partial<HighRiskActionCheck> | null;
  if (
    value === null ||
    typeof value !== 'object' ||
    value.version !== HIGH_RISK_ACTION_CHECK_VERSION ||
    !Array.isArray(value.counterparties)
  )
    throw new Error('invalid-high-risk-action-check');
  return value as HighRiskActionCheck;
}

export const NOT_EXECUTED_NOTE = '没有执行。';
export const SAME_BATCH_NOTE = '本批未执行，见同批回执。';

/** What the town is told instead of running a held call (never sent; the result is replaced). */
const HELD_RESULT = Object.freeze({
  ok: false,
  error: 'not-executed-necessary-facts',
  revision: 0,
  simulationTime: 0,
});

type Peer = HighRiskActionCheck['counterparties'][number];

export type HighRiskHold = {
  readonly kind: 'supplement' | 'same-batch';
  readonly decisionType: HighRiskDecisionType;
  /** Counterparties first supplied by this call. */
  readonly gaps: readonly Peer[];
  /** Counterparties already supplied by an earlier call of the same batch. */
  readonly inBatch: readonly Peer[];
};

export type HighRiskGateStats = {
  /** Calls the town was asked about. */
  checks: number;
  /** Calls held with a receipt of missing facts. */
  supplements: number;
  /** Calls held as part of a batch already answered. */
  sameBatch: number;
  /** Checks that failed (the call ran as without the gate). */
  failures: number;
  /** Large payments with no threshold configured anywhere (the call was not guarded). */
  configGaps: number;
};

type Section = { readonly name: string; readonly lines: Map<string, string> };
type Receipt = { readonly sections: Map<string, Section> };

const related = (peer: Peer): readonly NecessaryFactItem[] =>
  peer.facts.items.filter((item) => item.counterpartyRelated);

function receiptContent(receipt: Receipt): string {
  const parts = [`${NOT_EXECUTED_NOTE}这件事牵涉的人，有些事实这次还没给你看全：`];
  for (const [id, section] of receipt.sections) {
    parts.push(`【${section.name === id ? id : `${section.name}（${id}）`}】`);
    for (const line of section.lines.values()) parts.push(`- ${line}`);
  }
  parts.push('仍要这样办的话，再发起一次就照常办理。');
  return JSON.stringify({ ok: false, notExecuted: 'necessary-facts', text: parts.join('\n') });
}

export class HighRiskGate {
  /** Marks of the request whose reply is being run. */
  private marks: readonly NecessaryDeliveryMark[] = [];
  /** People supplied in an earlier batch of this wake: their next calls run directly. */
  private readonly suppliedThisWake = new Set<string>();
  /** People supplied in the current batch, by the message index of their receipt. */
  private batchSupplied = new Map<string, number>();
  private batchReceipts = new Map<number, Receipt>();
  private pending: HighRiskHold | undefined;
  readonly stats: HighRiskGateStats = {
    checks: 0,
    supplements: 0,
    sameBatch: 0,
    failures: 0,
    configGaps: 0,
  };

  constructor(private readonly load: HighRiskActionCheckLoader) {}

  /** The messages one request actually sent: only their own unchanged marks count. */
  observeRequest(sent: readonly ChatMessage[]): void {
    const marks: NecessaryDeliveryMark[] = [];
    for (const message of sent) {
      const carried = necessaryDeliveryMarksOf(message);
      if (carried !== undefined) marks.push(...carried.marks);
    }
    this.marks = marks;
  }

  /** A new model output's calls begin; the previous batch's people count as supplied. */
  beginBatch(): void {
    for (const id of this.batchSupplied.keys()) this.suppliedThisWake.add(id);
    this.batchSupplied = new Map();
    this.batchReceipts = new Map();
    this.pending = undefined;
  }

  /** The invoke for one call: asks the town first, and holds the call when it must. */
  invokeFor(invoke: ResidentAgentInvoke): ResidentAgentInvoke {
    return async (request, connection) => {
      if (!CANDIDATES.has(request.name)) return invoke(request, connection);
      this.stats.checks++;
      let check: HighRiskActionCheck;
      try {
        check = await this.load(request);
      } catch {
        this.stats.failures++;
        return invoke(request, connection);
      }
      if (check.skipped === 'large-threshold-config-gap') this.stats.configGaps++;
      const action = check.action;
      if (action === undefined) return invoke(request, connection);
      const type = action.decisionType;
      const inBatch = check.counterparties.filter((peer) =>
        this.batchSupplied.has(peer.counterpartyId),
      );
      const gaps = check.counterparties.filter(
        (peer) =>
          !this.batchSupplied.has(peer.counterpartyId) &&
          !this.suppliedThisWake.has(peer.counterpartyId) &&
          related(peer).length > 0 &&
          !necessaryDeliveryCovers(this.marks, peer.counterpartyId, type),
      );
      if (gaps.length === 0 && inBatch.length === 0) return invoke(request, connection);
      this.pending = {
        kind: gaps.length > 0 ? 'supplement' : 'same-batch',
        decisionType: type,
        gaps,
        inBatch,
      };
      return HELD_RESULT;
    };
  }

  /** The hold the last call's invoke decided, once. */
  takeHold(): HighRiskHold | undefined {
    const hold = this.pending;
    this.pending = undefined;
    return hold;
  }

  /**
   * The answer to a held call placed at `index` of the messages, and the earlier receipts of this
   * batch whose content grows by lines this call adds for the same people.
   */
  settle(
    hold: HighRiskHold,
    index: number,
  ): { readonly content: string; readonly amend: readonly { index: number; content: string }[] } {
    const amended = new Set<number>();
    // Lines of this decision for people already answered in this batch join their receipt.
    for (const peer of hold.inBatch) {
      const at = this.batchSupplied.get(peer.counterpartyId)!;
      const section = this.batchReceipts.get(at)!.sections.get(peer.counterpartyId)!;
      if (necessaryDeliveryCovers(this.marks, peer.counterpartyId, hold.decisionType)) continue;
      for (const item of related(peer))
        if (!section.lines.has(item.itemId)) {
          section.lines.set(item.itemId, item.line);
          amended.add(at);
        }
    }
    const amend = [...amended].map((at) => ({
      index: at,
      content: receiptContent(this.batchReceipts.get(at)!),
    }));
    if (hold.kind === 'same-batch') {
      this.stats.sameBatch++;
      return {
        content: JSON.stringify({ ok: false, notExecuted: 'same-batch', text: SAME_BATCH_NOTE }),
        amend,
      };
    }
    this.stats.supplements++;
    const receipt: Receipt = { sections: new Map() };
    for (const peer of hold.gaps) {
      receipt.sections.set(peer.counterpartyId, {
        name: peer.name,
        lines: new Map(related(peer).map((item) => [item.itemId, item.line])),
      });
      this.batchSupplied.set(peer.counterpartyId, index);
    }
    this.batchReceipts.set(index, receipt);
    return { content: receiptContent(receipt), amend };
  }
}
