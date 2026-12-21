/**
 * Deterministic acceptance driver for the three-town generation-2 preset (`civilization-2024-g2-v2`):
 * opens a founded civilization, runs its 168 one-hour epochs, and scripts a few residents strictly
 * through the generation-2 tools (`look`/`do`/`go`/`habit`; never `town`/`org`) for one neighbour
 * trade (enterprise buyer and seller), one sojourn and return, and one neighbour gazette read.
 * Each town's scripted residents also take a homestead through grant, permit, construction and
 * move-in, and file and rule one court case through the generation-2 menus/tools. Everyone else
 * keeps their own habits (sleep, eat, work) run by their bodies; the run reports populations,
 * deaths, output, trade amounts and the per-town governance checks. Evidence: deterministic
 * script, no model.
 */
import { createHash } from 'node:crypto';
import { closeSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import {
  civilizationPaths,
  civLedgerGenesisHash,
  forEachCommittedRecord,
  legalCapacityOf,
  OpenSocietyRuntime,
  openCivLedger,
  openSocietyTownHandle,
  readCivilizationManifest,
  recoverCivCoordinator,
  runCivEpoch,
  type CivTownHandle,
  type OpenSocietyCommit,
} from '@aivilization/worker';
import {
  civPopulationOf,
  isResidentPresent,
  permitsOf,
  propertyRegistryOf,
  readInterTownTradeState,
  w3PropertyStateOf,
} from '@aivilization/world';
import { executeAiNativeTool } from './residentAgentToolsAiNative';
import type { TownConnection } from './townConnection';

const EPOCHS = 7 * 24;

type MenuItem = { readonly handle: string; readonly label: string };
type G2Result = {
  readonly ok: boolean;
  readonly parsed: Record<string, unknown> | undefined;
  readonly raw: string;
  readonly error?: string;
};
type StepRecord = {
  readonly at: number;
  readonly townId: string;
  readonly actorId: string;
  readonly step: string;
  readonly ok: boolean;
  readonly detail: string;
};

function parseJson(text: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(text) as unknown;
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function parseItems(lines: readonly string[]): MenuItem[] {
  const items: MenuItem[] = [];
  for (const line of lines) {
    const match = /^\[(h[a-z0-9]+)\]\s*(.+)$/u.exec(line);
    if (match !== null) items.push({ handle: match[1]!, label: match[2]! });
  }
  return items;
}

type TownRun = {
  readonly townId: string;
  readonly root: string;
  readonly runtime: OpenSocietyRuntime;
  readonly handle: CivTownHandle;
};

type BuildPhase =
  | 'land-apply'
  | 'land-accept'
  | 'permit-apply'
  | 'permit-decide'
  | 'materials'
  | 'start'
  | 'complete-wait'
  | 'go'
  | 'move-wait'
  | 'done'
  | 'failed';

type CasePhase = 'waiting' | 'rule' | 'done' | 'failed';

type TownGovernanceWork = {
  readonly townId: string;
  readonly parcelId: string;
  readonly areaSqm: number;
  seatsVerified: boolean;
  mayorId?: string;
  judgeId?: string;
  builder?: string;
  filer?: string;
  respondent?: string;
  caseCite?: string;
  caseId?: string;
  casePhase: CasePhase;
  caseFiledAtEpoch?: number;
  buildPhase: BuildPhase;
  proposalId?: string;
  permitId?: string;
  buildProcessId?: string;
  buildDueAt?: number;
  builtLocationId?: string;
  goIssuedAtEpoch?: number;
  landGranted: boolean;
  permitGranted: boolean;
  constructionCompleted: boolean;
  movedIn: boolean;
  caseFiled: boolean;
  caseRuled: boolean;
};

class MultiTownScript {
  readonly towns: ReadonlyMap<string, TownRun>;
  readonly steps: StepRecord[] = [];
  readonly governance = new Map<string, TownGovernanceWork>();
  private seq = 0;
  private pageSeq = 0;

  constructor(towns: ReadonlyMap<string, TownRun>) {
    this.towns = towns;
    for (const townId of towns.keys()) {
      this.governance.set(townId, {
        townId,
        parcelId: 'parcel-grant-west-1',
        areaSqm: 20,
        seatsVerified: false,
        casePhase: 'waiting',
        buildPhase: 'land-apply',
        landGranted: false,
        permitGranted: false,
        constructionCompleted: false,
        movedIn: false,
        caseFiled: false,
        caseRuled: false,
      });
    }
  }

  private officeHolder(townId: string, officeId: string): string | undefined {
    return this.town(townId).runtime.state.world.publicGovernance?.authority.offices?.seats[
      officeId
    ]?.holder?.residentId;
  }

  private eligibleAdults(townId: string): string[] {
    const state = this.town(townId).runtime.state;
    return Object.keys(state.world.agents)
      .filter((id) => {
        const resident = state.residents[id];
        return (
          resident !== undefined &&
          resident.deceased === undefined &&
          legalCapacityOf(state, id) === 'full'
        );
      })
      .sort((a, b) => a.localeCompare(b, 'en'));
  }

  private async stepTownBuild(
    townId: string,
    work: TownGovernanceWork,
    epoch: number,
  ): Promise<void> {
    const town = this.town(townId);
    const state = town.runtime.state;
    const builder = work.builder;
    if (builder === undefined) return;
    if (state.residents[builder]?.deceased !== undefined) {
      if (work.buildPhase !== 'failed')
        this.record(townId, builder, '建房居民仍健在', false, '建房居民已死亡');
      work.buildPhase = 'failed';
      return;
    }
    const parcelId = work.parcelId;
    if (work.buildPhase === 'land-apply') {
      const res = await this.pickAndDo(townId, builder, {
        step: '政务 App 申请宅基地 parcel-grant-west-1',
        app: '政务',
        more: true,
        match: new RegExp(`^申请宅基地 ${parcelId}`, 'u'),
      });
      if (!res.ok) {
        work.buildPhase = 'failed';
        return;
      }
      const mayor = this.officeHolder(townId, 'mayor') ?? work.mayorId;
      const proposal = Object.values(town.runtime.state.agreements?.agreements ?? {}).find(
        (agreement) =>
          agreement.status === 'open' &&
          agreement.proposerId === builder &&
          agreement.counterpartyId === mayor &&
          agreement.legs.some((leg) => leg.kind === 'act' && leg.operation === 'land.grant'),
      );
      if (proposal === undefined) {
        this.record(townId, builder, '宅基地申请生成待镇长审批', false, '未生成宅基地约定');
        work.buildPhase = 'failed';
        return;
      }
      work.proposalId = proposal.id;
      work.buildPhase = 'land-accept';
      return;
    }
    if (work.buildPhase === 'land-accept') {
      const mayor = this.officeHolder(townId, 'mayor') ?? work.mayorId;
      if (mayor === undefined || work.proposalId === undefined) {
        work.buildPhase = 'failed';
        return;
      }
      const res = await this.pickAndDo(townId, mayor, {
        step: '镇长在待办里答应宅基地分配',
        more: true,
        match: new RegExp(`^答应 ${work.proposalId}`, 'u'),
      });
      if (!res.ok) {
        work.buildPhase = 'failed';
        return;
      }
      const registry = propertyRegistryOf(town.runtime.state.world);
      const useRight = Object.values(registry.records).find(
        (record) =>
          record.parcelId === parcelId &&
          record.rightKind === 'use-right' &&
          record.holderId === builder,
      );
      work.landGranted = useRight !== undefined;
      if (!work.landGranted) {
        this.record(townId, builder, '核对批地结果', false, '未登记宅基地使用权');
        work.buildPhase = 'failed';
        return;
      }
      work.buildPhase = 'permit-apply';
      return;
    }
    if (work.buildPhase === 'permit-apply') {
      const res = await this.pickAndDo(townId, builder, {
        step: `政务 App 申请建房开发许可（${work.areaSqm}㎡）`,
        app: '政务',
        more: true,
        match: new RegExp(`^申请建房开发许可（地块 ${parcelId}`, 'u'),
        quantity: String(work.areaSqm),
      });
      if (!res.ok) {
        work.buildPhase = 'failed';
        return;
      }
      const permit = Object.values(permitsOf(town.runtime.state.world)).find(
        (entry) =>
          entry.applicantId === builder &&
          entry.parcelId === parcelId &&
          entry.status === 'applied',
      );
      if (permit === undefined) {
        this.record(townId, builder, '核对开发许可申请已提交', false, '未找到许可申请');
        work.buildPhase = 'failed';
        return;
      }
      work.permitId = permit.permitId;
      work.buildPhase = 'permit-decide';
      return;
    }
    if (work.buildPhase === 'permit-decide') {
      const mayor = this.officeHolder(townId, 'mayor') ?? work.mayorId;
      if (mayor === undefined) {
        work.buildPhase = 'failed';
        return;
      }
      const res = await this.pickAndDo(townId, mayor, {
        step: '镇长批准建房开发许可',
        app: '政务',
        more: true,
        match: new RegExp(`^批准开发许可 .*地块 ${parcelId}`, 'u'),
      });
      if (!res.ok) {
        work.buildPhase = 'failed';
        return;
      }
      const permit =
        work.permitId === undefined
          ? undefined
          : permitsOf(town.runtime.state.world)[work.permitId];
      work.permitGranted = permit?.status === 'granted';
      if (!work.permitGranted) {
        this.record(townId, builder, '核对开发许可已批准', false, '许可未批准');
        work.buildPhase = 'failed';
        return;
      }
      work.buildPhase = 'materials';
      return;
    }
    if (work.buildPhase === 'materials') {
      const definition = town.runtime.manifest.townDefinition;
      const spec = definition?.w2?.builtStock.specs.find((entry) => entry.specId === 'old-brick');
      if (spec === undefined) {
        this.record(townId, builder, '读取自建房规格', false, '缺少 old-brick 规格');
        work.buildPhase = 'failed';
        return;
      }
      for (const [commodity, perSqm] of Object.entries(spec.materialCosts)) {
        const need = Math.ceil(perSqm * work.areaSqm);
        const have = town.runtime.state.world.agents[builder]?.inventory[commodity] ?? 0;
        if (have >= need) continue;
        const buy = await this.pickAndDo(townId, builder, {
          step: `外地买建材 ${commodity}×${need - have}`,
          app: '外地',
          more: true,
          match: new RegExp(`^(?:【[^】]+】)?从外地买 ${commodity}，`, 'u'),
          quantity: String(need - have),
        });
        if (!buy.ok) {
          work.buildPhase = 'failed';
          return;
        }
      }
      work.buildPhase = 'start';
      return;
    }
    if (work.buildPhase === 'start') {
      const res = await this.pickAndDo(townId, builder, {
        step: `组织 App 开工盖房（${work.areaSqm}㎡，工期 1 天）`,
        app: '组织',
        more: true,
        match: new RegExp(`^开工盖房（地块 ${parcelId}.*规格 old-brick`, 'u'),
        quantity: '1',
      });
      if (!res.ok) {
        work.buildPhase = 'failed';
        return;
      }
      const proc = Object.values(
        w3PropertyStateOf(town.runtime.state.world).construction?.open ?? {},
      ).find((entry) => entry.parcelId === parcelId);
      if (proc === undefined) {
        this.record(townId, builder, '核对在建工程', false, '未找到在建工程');
        work.buildPhase = 'failed';
        return;
      }
      work.buildProcessId = proc.processId;
      work.buildDueAt = proc.at + proc.durationMs;
      work.buildPhase = 'complete-wait';
      return;
    }
    if (work.buildPhase === 'complete-wait') {
      if (work.buildDueAt === undefined) {
        work.buildPhase = 'failed';
        return;
      }
      if (town.runtime.state.world.clock.now < work.buildDueAt + 60_000) return;
      const res = await this.pickAndDo(townId, builder, {
        step: '组织 App 竣工验收并领取产权',
        app: '组织',
        more: true,
        match: new RegExp(`^竣工验收并领取产权（地块 ${parcelId}`, 'u'),
      });
      if (!res.ok) {
        work.buildPhase = 'failed';
        return;
      }
      const world = town.runtime.state.world;
      const title = Object.values(propertyRegistryOf(world).records).find(
        (record) =>
          record.parcelId === parcelId &&
          record.rightKind === 'building-title' &&
          record.holderId === builder,
      );
      const builtLocation = Object.values(world.locations).find(
        (location) =>
          location.kind === 'residence' && location.source?.startsWith(`built-stock:${parcelId}:`),
      );
      work.constructionCompleted = title !== undefined && builtLocation !== undefined;
      if (!work.constructionCompleted) {
        this.record(townId, builder, '核对竣工产权与新住宅', false, '未登记产权或未生成新住宅');
        work.buildPhase = 'failed';
        return;
      }
      work.builtLocationId = builtLocation!.locationId;
      work.buildPhase = 'go';
      return;
    }
    if (work.buildPhase === 'go') {
      if (work.builtLocationId === undefined) {
        work.buildPhase = 'failed';
        return;
      }
      const go = await this.g2(townId, builder, 'go', {
        to: work.builtLocationId,
        how: 'walk',
      });
      this.record(
        townId,
        builder,
        '步行前往新建住宅',
        go.ok,
        go.ok ? `去 ${work.builtLocationId}` : (go.error ?? go.raw),
      );
      if (!go.ok) {
        work.buildPhase = 'failed';
        return;
      }
      work.goIssuedAtEpoch = epoch;
      work.buildPhase = 'move-wait';
      return;
    }
    if (work.buildPhase === 'move-wait') {
      if (work.builtLocationId === undefined) {
        work.buildPhase = 'failed';
        return;
      }
      const world = town.runtime.state.world;
      const agent = world.agents[builder];
      if (
        agent?.locationId === work.builtLocationId &&
        world.transitByAgent?.[builder] === undefined
      ) {
        const res = await this.pickAndDo(townId, builder, {
          step: '此地菜单搬入新建住宅',
          more: true,
          match: /^搬到这里住（这里有你的房子/u,
        });
        if (!res.ok) {
          work.buildPhase = 'failed';
          return;
        }
        const nowAgent = town.runtime.state.world.agents[builder];
        work.movedIn = nowAgent?.residenceLocationId === work.builtLocationId;
        if (!work.movedIn) {
          this.record(townId, builder, '核对搬入新建住宅', false, '住址未更新');
          work.buildPhase = 'failed';
          return;
        }
        work.buildPhase = 'done';
        return;
      }
      // A body plan stopped by an earlier routine may need one fresh walk; do it only after the
      // issued plan has had several epochs to finish, never as a new resident choice.
      if (
        work.goIssuedAtEpoch !== undefined &&
        epoch >= work.goIssuedAtEpoch + 6 &&
        world.transitByAgent?.[builder] === undefined
      ) {
        const intent = town.runtime.state.residents[builder]?.body?.intent;
        if (intent !== undefined && ['stopped', 'cancelled', 'exited'].includes(intent.status)) {
          const go = await this.g2(townId, builder, 'go', {
            to: work.builtLocationId,
            how: 'walk',
          });
          if (go.ok) work.goIssuedAtEpoch = epoch;
        }
      }
    }
  }

  private async stepTownCase(
    townId: string,
    work: TownGovernanceWork,
    epoch: number,
  ): Promise<void> {
    const town = this.town(townId);
    if (work.casePhase === 'waiting') {
      const filer = work.filer;
      const respondent = work.respondent;
      if (filer === undefined || respondent === undefined) {
        work.casePhase = 'failed';
        return;
      }
      const cite = work.caseCite ?? 'county-office';
      const filed = await this.g2(townId, filer, 'appeal', {
        action: 'file',
        against: respondent,
        cite,
        text: '公共事务纠纷，请镇上法官按事实裁决',
      });
      const caseId = (filed.parsed?.data as { readonly case?: unknown } | undefined)?.case;
      const id = typeof caseId === 'string' ? caseId : undefined;
      const record = id === undefined ? undefined : town.runtime.state.agreements?.cases[id];
      work.caseFiled = filed.ok && id !== undefined && record !== undefined;
      this.record(
        townId,
        filer,
        '政务/判案：居民向镇上法官立案',
        work.caseFiled,
        work.caseFiled
          ? `案件 ${id}（原告 ${filer}，被告 ${respondent}）`
          : (filed.error ?? filed.raw),
      );
      if (!work.caseFiled || id === undefined) {
        work.casePhase = 'failed';
        return;
      }
      work.caseId = id;
      work.caseFiledAtEpoch = epoch;
      work.casePhase = 'rule';
      return;
    }
    if (work.casePhase === 'rule') {
      if (work.caseFiledAtEpoch !== undefined && epoch <= work.caseFiledAtEpoch) return;
      if (work.caseId === undefined || work.filer === undefined || work.respondent === undefined) {
        work.casePhase = 'failed';
        return;
      }
      const judge = this.officeHolder(townId, 'judge') ?? work.judgeId;
      if (
        judge === undefined ||
        judge === work.filer ||
        judge === work.respondent ||
        town.runtime.state.world.agents[judge] === undefined
      )
        return;
      const filerBefore = town.runtime.state.world.agents[work.filer]?.balance ?? 0;
      const respondentBefore = town.runtime.state.world.agents[work.respondent]?.balance ?? 0;
      const ruled = await this.g2(townId, judge, 'appeal', {
        action: 'rule',
        ref: work.caseId,
        text: '判被告向原告支付 1 元',
        remedies: [
          {
            kind: 'transfer',
            from: work.respondent,
            to: work.filer,
            amount: '1 元',
          },
        ],
      });
      const caseNow = town.runtime.state.agreements?.cases[work.caseId];
      const filerAfter = town.runtime.state.world.agents[work.filer]?.balance ?? 0;
      const respondentAfter = town.runtime.state.world.agents[work.respondent]?.balance ?? 0;
      const moved = filerAfter - filerBefore === 100 && respondentBefore - respondentAfter === 100;
      work.caseRuled = ruled.ok && caseNow?.status === 'ruled' && moved;
      this.record(
        townId,
        judge,
        '法官判案：判被告向原告支付 1 元',
        work.caseRuled,
        work.caseRuled
          ? `案件 ${work.caseId} 已裁决；原告 ${work.filer} 收 1 元，被告 ${work.respondent} 付 1 元`
          : `${ruled.error ?? ruled.raw}；案件状态=${caseNow?.status ?? 'missing'}，金额变化=${filerAfter - filerBefore}/${respondentBefore - respondentAfter}`,
      );
      work.casePhase = work.caseRuled ? 'done' : 'failed';
    }
  }

  async stepGovernance(epoch: number): Promise<void> {
    for (const townId of [...this.towns.keys()].sort()) {
      const work = this.governance.get(townId);
      if (work === undefined) continue;
      const town = this.town(townId);
      if (!work.seatsVerified) {
        if (epoch < 1) continue;
        const mayor = this.officeHolder(townId, 'mayor');
        const judge = this.officeHolder(townId, 'judge');
        const state = town.runtime.state;
        const valid =
          mayor !== undefined &&
          judge !== undefined &&
          mayor !== judge &&
          [mayor, judge].every(
            (id) =>
              state.world.agents[id] !== undefined && state.residents[id]?.deceased === undefined,
          );
        if (!valid) continue;
        work.seatsVerified = true;
        work.mayorId = mayor;
        work.judgeId = judge;
        this.record(townId, mayor, '镇上公职由居民担任', true, `镇长=${mayor} 法官=${judge}`);
        const adults = this.eligibleAdults(townId);
        const offices = new Set(
          Object.values(state.world.publicGovernance?.authority.offices?.seats ?? {})
            .map((seat) => seat.holder?.residentId)
            .filter((id): id is string => typeof id === 'string'),
        );
        const builderPool = adults
          .filter((id) => !offices.has(id))
          .sort((a, b) => {
            const aAgent = state.world.agents[a];
            const bAgent = state.world.agents[b];
            const employed =
              Number(bAgent?.job !== null && bAgent?.job !== undefined) -
              Number(aAgent?.job !== null && aAgent?.job !== undefined);
            if (employed !== 0) return employed;
            const balance = (bAgent?.balance ?? 0) - (aAgent?.balance ?? 0);
            return balance !== 0 ? balance : a.localeCompare(b, 'en');
          });
        const builder =
          builderPool.find((id) => (state.world.agents[id]?.balance ?? 0) >= 1_500_000) ??
          builderPool[0];
        if (builder === undefined) {
          work.buildPhase = 'failed';
          work.casePhase = 'failed';
          this.record(townId, 'system', '找建房与诉讼居民', false, '没有可用的成年居民');
          continue;
        }
        work.builder = builder;
        const parties = adults.filter(
          (id) =>
            !offices.has(id) && id !== builder && (state.world.agents[id]?.balance ?? 0) >= 10_000,
        );
        const filer = parties[0];
        const respondent = parties.find((id) => id !== filer);
        if (filer === undefined || respondent === undefined) {
          work.casePhase = 'failed';
          this.record(townId, 'system', '找诉讼双方居民', false, '没有两名合适居民');
        } else {
          work.filer = filer;
          work.respondent = respondent;
          work.caseCite = state.world.agents[filer]?.residenceLocationId ?? 'county-office';
        }
      }
      if (!work.seatsVerified) continue;
      if (work.buildPhase !== 'failed' && work.buildPhase !== 'done')
        await this.stepTownBuild(townId, work, epoch);
      if (work.casePhase !== 'failed' && work.casePhase !== 'done')
        await this.stepTownCase(townId, work, epoch);
    }
  }

  private town(townId: string): TownRun {
    const found = this.towns.get(townId);
    if (found === undefined) throw new Error(`unknown-town:${townId}`);
    return found;
  }

  now(townId = 'lingkou'): number {
    return this.town(townId).runtime.state.world.clock.now;
  }

  async g2(
    townId: string,
    actorId: string,
    toolName: string,
    args: Readonly<Record<string, unknown>>,
    requestId?: string,
  ): Promise<G2Result> {
    const { runtime } = this.town(townId);
    const connection: TownConnection = { endpoint: 'in-process://multi-town', token: actorId };
    const invoke = (request: OpenToolRequest) => {
      const result = runtime.invoke(actorId, {
        ...request,
        requestId: requestId ?? `mt-${++this.seq}`,
      });
      return Promise.resolve(result);
    };
    runtime.beginTurn(actorId);
    try {
      const outcome = await executeAiNativeTool(toolName, args, connection, invoke);
      const parsed = parseJson(outcome.content);
      const error =
        typeof parsed?.error === 'string' ? parsed.error : outcome.ok ? undefined : outcome.content;
      return {
        ok: outcome.ok,
        parsed,
        raw: outcome.content,
        ...(error === undefined ? {} : { error }),
      };
    } finally {
      runtime.finishTurn(actorId, { summary: 'multi-town-acceptance' });
    }
  }

  record(townId: string, actorId: string, step: string, ok: boolean, detail: string): void {
    this.steps.push({ at: this.now(townId), townId, actorId, step, ok, detail });
  }

  async look(
    townId: string,
    actorId: string,
    options: {
      readonly app?: string;
      readonly more?: boolean;
      readonly object?: string;
      readonly category?: string;
      readonly place?: string;
    } = {},
  ): Promise<{ readonly ok: boolean; readonly items: readonly MenuItem[]; readonly raw: string }> {
    const lines: string[] = [];
    let raw = '';
    let cursor: string | undefined;
    let ok = true;
    let pages = 0;
    do {
      const args: Record<string, unknown> = {};
      if (options.app !== undefined) args.app = options.app;
      if (options.more !== undefined) args.more = options.more;
      if (options.object !== undefined) args.object = options.object;
      if (options.category !== undefined) args.category = options.category;
      if (options.place !== undefined) args.place = options.place;
      if (cursor !== undefined) args.cursor = cursor;
      const res = await this.g2(townId, actorId, 'look', args, `mt-look-${++this.pageSeq}`);
      if (!res.ok && pages === 0) return { ok: false, items: [], raw: res.raw };
      ok = res.ok;
      raw = raw === '' ? res.raw : `${raw}\n${res.raw}`;
      const data = res.parsed?.data as
        | { readonly menu?: readonly string[]; readonly nextCursor?: unknown }
        | undefined;
      if (Array.isArray(data?.menu))
        lines.push(...data.menu.filter((entry): entry is string => typeof entry === 'string'));
      cursor = typeof data?.nextCursor === 'string' ? data.nextCursor : undefined;
      pages += 1;
    } while (cursor !== undefined && pages < 60);
    return { ok, items: parseItems(lines), raw };
  }

  async pickAndDo(
    townId: string,
    actorId: string,
    input: {
      readonly step: string;
      readonly app?: string;
      readonly more?: boolean;
      readonly object?: string;
      readonly category?: string;
      readonly place?: string;
      readonly match: RegExp;
      readonly quantity?: string;
      readonly amount?: string;
      readonly maxPrice?: string;
      readonly text?: string;
      readonly to?: string;
    },
  ): Promise<{ readonly ok: boolean; readonly outcome?: G2Result; readonly item?: MenuItem }> {
    const menu = await this.look(townId, actorId, {
      ...(input.app === undefined ? {} : { app: input.app }),
      ...(input.more === undefined ? {} : { more: input.more }),
      ...(input.object === undefined ? {} : { object: input.object }),
      ...(input.category === undefined ? {} : { category: input.category }),
      ...(input.place === undefined ? {} : { place: input.place }),
    });
    const item = menu.items.find((candidate) => input.match.test(candidate.label));
    if (item === undefined) {
      this.record(
        townId,
        actorId,
        input.step,
        false,
        `菜单(${input.app ?? '此地'})未找到 ${String(input.match)}；现有 ${menu.items.length} 项：${menu.items
          .slice(0, 5)
          .map((entry) => entry.label)
          .join(' | ')}`,
      );
      return { ok: false };
    }
    const doArgs: Record<string, unknown> = { handle: item.handle };
    if (input.app !== undefined) doArgs.app = input.app;
    if (input.quantity !== undefined) doArgs.quantity = input.quantity;
    if (input.amount !== undefined) doArgs.amount = input.amount;
    if (input.maxPrice !== undefined) doArgs.maxPrice = input.maxPrice;
    if (input.text !== undefined) doArgs.text = input.text;
    if (input.to !== undefined) doArgs.to = input.to;
    const outcome = await this.g2(townId, actorId, 'do', doArgs);
    this.record(
      townId,
      actorId,
      input.step,
      outcome.ok,
      outcome.ok
        ? `[${item.handle}] ${item.label}`
        : `[${item.handle}] ${item.label} -> ${outcome.error ?? outcome.raw}`,
    );
    return { ok: outcome.ok, outcome, item };
  }

  async setupHabits(): Promise<void> {
    for (const [townId, town] of this.towns) {
      const state = town.runtime.state;
      const ids = Object.keys(state.residents).sort();
      for (const actorId of ids) {
        const resident = state.residents[actorId];
        if (resident === undefined || resident.deceased !== undefined) continue;
        const agent = state.world.agents[actorId];
        if (agent === undefined) continue;
        const capacity = legalCapacityOf(state, actorId);
        if (capacity !== 'full') continue;
        const sleep = await this.g2(townId, actorId, 'habit', {
          action: 'set',
          kind: 'sleep',
          at: '22:00',
          until: '06:30',
        });
        if (!sleep.ok)
          this.record(townId, actorId, '设置睡觉习惯', false, sleep.error ?? sleep.raw);
        const eat = await this.g2(townId, actorId, 'habit', {
          action: 'set',
          kind: 'eat',
          food: '大米',
          below: 45,
        });
        if (!eat.ok) this.record(townId, actorId, '设置吃饭习惯', false, eat.error ?? eat.raw);
      }
      // Draft work habits from opening contracts are confirmed through the jobs app menu.
      for (const actorId of ids) {
        const stateNow = town.runtime.state;
        const drafts = (stateNow.residents[actorId]?.routines ?? []).filter(
          (routine) => routine.status === 'draft' && routine.spec.kind === 'commute-work',
        );
        if (drafts.length === 0) continue;
        if (legalCapacityOf(stateNow, actorId) !== 'full') continue;
        const confirm = await this.pickAndDo(townId, actorId, {
          step: '职场菜单确认开镇前上班钟点',
          app: '职场',
          more: true,
          match: /^开镇前你的上班钟点/u,
        });
        if (!confirm.ok) break;
      }
    }
  }
}

export type MultiTownAcceptanceResult = {
  readonly root: string;
  readonly epochs: number;
  readonly steps: readonly StepRecord[];
  readonly towns: readonly {
    readonly townId: string;
    readonly population: number;
    readonly alive: number;
    readonly deaths: number;
    readonly deathCauses: Readonly<Record<string, number>>;
    readonly output: Readonly<Record<string, number>>;
    readonly m0InitialCents: number;
    readonly m0FinalCents: number;
    readonly trade: {
      readonly offers: number;
      readonly completedContracts: number;
      readonly goodsCents: number;
      readonly freightCents: number;
      readonly totalCents: number;
      readonly counterparties: readonly string[];
    };
  }[];
  readonly tradeSummary: {
    readonly commodity: string;
    readonly quantity: number;
    readonly goodsCents: number;
    readonly freightCents: number;
    readonly totalCents: number;
    readonly buyerTown: string;
    readonly sellerTown: string;
    readonly buyerEnterpriseId: string;
    readonly sellerEnterpriseId: string;
    readonly buyerStatus: string;
    readonly sellerStatus: string;
    readonly completed: boolean;
  };
  readonly migration: {
    readonly actorId: string;
    readonly fromTown: string;
    readonly toTown: string;
    readonly departed: boolean;
    readonly arrived: boolean;
    readonly returned: boolean;
  };
  readonly gazette: {
    readonly townId: string;
    readonly day: number | undefined;
    readonly values: unknown;
  };
  readonly observatoryReadOnly: boolean;
  readonly conservation: {
    readonly verified: boolean;
    readonly failures: readonly string[];
  };
  readonly governance: readonly {
    readonly townId: string;
    readonly mayorId: string;
    readonly judgeId: string;
    readonly builder: string;
    readonly parcelId: string;
    readonly landGranted: boolean;
    readonly permitGranted: boolean;
    readonly constructionCompleted: boolean;
    readonly builtLocationId: string;
    readonly movedIn: boolean;
    readonly caseId: string;
    readonly caseStatus: string;
    readonly caseFiled: boolean;
    readonly caseRuled: boolean;
    readonly officeSeatsResidentHeld: boolean;
  }[];
};

export async function runMultiTownAcceptance(input: {
  readonly root: string;
  readonly epochs?: number;
}): Promise<MultiTownAcceptanceResult> {
  const root = input.root;
  const epochs = input.epochs ?? EPOCHS;
  const civ = readCivilizationManifest(root);
  const paths = civilizationPaths(root);
  const ledger = openCivLedger({
    genesisHash: civLedgerGenesisHash(civ.definitionDigest),
    path: paths.ledger,
  });
  const townIds = Object.keys(civ.towns).sort();
  const towns = new Map<string, TownRun>();
  const handles: CivTownHandle[] = [];
  for (const townId of townIds) {
    const townRoot = join(root, civ.towns[townId] ?? `towns/${townId}`);
    const runtime = new OpenSocietyRuntime(townRoot);
    const run: TownRun = { townId, root: townRoot, runtime, handle: undefined as never };
    const handle = openSocietyTownHandle({ townId, runtime });
    (run as { handle: CivTownHandle }).handle = handle;
    towns.set(townId, run);
    handles.push(handle);
  }
  const script = new MultiTownScript(towns);
  const initialM0 = Object.fromEntries(
    townIds.map((townId) => [townId, towns.get(townId)!.runtime.manifest.initialWorld.moneySupply]),
  ) as Record<string, number>;

  let migrationActor: string | undefined;
  const migrationFrom = 'lingkou';
  const migrationTo = 'hewan';
  let migrationPhase: 'waiting' | 'go' | 'at-origin' | 'at-destination' | 'returned' | 'failed' =
    'waiting';
  let migrationGoIssued = false;
  let migrationReturnIssued = false;
  let migrationArrived = false;
  const presentIn = (state: OpenSocietyRuntime['state'], actorId: string): boolean =>
    state.world.agents[actorId] !== undefined && isResidentPresent(state.world, actorId);
  let gazetteRead: { townId: string; day: number | undefined; values: unknown } = {
    townId: 'lingkou',
    day: undefined,
    values: null,
  };
  const tradeCommodity = '黏土';
  const tradeQuantity = 10;
  const resultSteps = () => script.steps;

  const migrationCandidate = (): string | undefined => {
    const town = towns.get(migrationFrom)!;
    const state = town.runtime.state;
    const partnerships = new Set(
      Object.values(state.households?.partnerships ?? {}).flatMap((entry) => entry.memberIds),
    );
    const seats = new Set(
      Object.values(state.world.publicGovernance?.authority.offices?.seats ?? {})
        .map((seat) => seat.holder?.residentId)
        .filter((id): id is string => typeof id === 'string'),
    );
    const guardianIds = new Set(
      Object.values(state.lifeCourse?.guardianships.records ?? {}).map(
        (record) => record.guardianId,
      ),
    );
    const adults = Object.values(state.world.agents)
      .filter((agent) => {
        const resident = state.residents[agent.agentId];
        return (
          resident !== undefined &&
          resident.deceased === undefined &&
          legalCapacityOf(state, agent.agentId) === 'full' &&
          agent.job === null &&
          agent.balance > 200_000
        );
      })
      .sort((a, b) => a.agentId.localeCompare(b.agentId, 'en'));
    return (
      adults.find(
        (agent) =>
          !partnerships.has(agent.agentId) &&
          !seats.has(agent.agentId) &&
          !guardianIds.has(agent.agentId),
      )?.agentId ?? adults[0]?.agentId
    );
  };

  const scriptedAt = async (epoch: number): Promise<void> => {
    await script.stepGovernance(epoch);
    // T = 26h: read a neighbour's gazette through the 外地 app (arrived after one day's delay).
    if (epoch === 26) {
      const hewanState = towns.get('hewan')!.runtime.state;
      const reader = Object.values(hewanState.world.agents).find((agent) => {
        const resident = hewanState.residents[agent.agentId];
        return (
          resident !== undefined &&
          resident.deceased === undefined &&
          legalCapacityOf(hewanState, agent.agentId) === 'full'
        );
      })?.agentId;
      if (reader !== undefined) {
        const read = await script.pickAndDo('hewan', reader, {
          step: '外地 App 读岭口镇公报',
          app: '外地',
          more: true,
          match: /读岭口镇公报/u,
        });
        if (read.ok) {
          const data = read.outcome?.parsed?.data as
            | { readonly gazette?: { readonly day?: number; readonly values?: unknown } }
            | undefined;
          gazetteRead = {
            townId: 'lingkou',
            day: data?.gazette?.day,
            values: data?.gazette?.values ?? null,
          };
        }
      }
    }

    // T = 27h: 岭口 brickworks offers clay to neighbours through the 外地 app.
    if (epoch === 27) {
      const seller =
        towns.get('lingkou')!.runtime.state.world.enterprises['brickworks']?.ownerAgentId;
      if (seller !== undefined) {
        await script.pickAndDo('lingkou', seller, {
          step: '外地 App 以岭口砖瓦窑名义挂单卖黏土',
          app: '外地',
          more: true,
          match: /挂到邻镇卖 黏土（岭口砖瓦窑的货/u,
          quantity: String(tradeQuantity),
          amount: '60 元',
        });
      }
    }

    // T = 28h: 河湾 cement works buys the clay as an enterprise through the 外地 app.
    if (epoch === 28) {
      const buyer =
        towns.get('hewan')!.runtime.state.world.enterprises['cement-works']?.ownerAgentId;
      if (buyer !== undefined) {
        await script.pickAndDo('hewan', buyer, {
          step: '外地 App 以河湾水泥作坊名义买邻镇黏土',
          app: '外地',
          more: true,
          match: /以河湾水泥作坊的名义买邻镇岭口 .*黏土/u,
        });
      }
    }

    // T = 31h: the migrant walks to the passenger station; once there, leaves for 河湾 on sojourn.
    if (epoch >= 31) {
      if (migrationActor === undefined && epoch === 31) {
        migrationActor = migrationCandidate();
        if (migrationActor === undefined) {
          migrationPhase = 'failed';
          script.record('lingkou', 'system', '找搬镇候选居民', false, '没有合适的成年人');
        }
      }
      if (
        migrationActor !== undefined &&
        migrationPhase !== 'returned' &&
        migrationPhase !== 'failed'
      ) {
        const origin = towns.get(migrationFrom)!;
        const destination = towns.get(migrationTo)!;
        const originState = origin.runtime.state;
        const destState = destination.runtime.state;
        const originPresent = presentIn(originState, migrationActor);
        const destPresent = presentIn(destState, migrationActor);
        const agent = originState.world.agents[migrationActor];
        const stationId = originState.world.locations
          ? origin.runtime.manifest.townDefinition?.civ?.trade?.federation?.passengerStationId
          : undefined;
        if (!destPresent && originPresent) {
          if (!migrationGoIssued && agent !== undefined && agent.locationId !== stationId) {
            migrationGoIssued = true;
            const go = await script.g2(migrationFrom, migrationActor, 'go', {
              to: stationId,
              how: 'walk',
            });
            script.record(
              migrationFrom,
              migrationActor,
              '去客运站',
              go.ok,
              go.ok ? `去 ${stationId}` : (go.error ?? go.raw),
            );
          } else if (agent?.locationId === stationId) {
            const depart = await script.pickAndDo(migrationFrom, migrationActor, {
              step: '客运站此地菜单暂住迁往河湾',
              match: /从客运站暂住去河湾/u,
              amount: '100 元',
            });
            if (depart.ok) migrationPhase = 'at-origin';
          }
        } else if (destPresent && !originPresent) {
          migrationPhase = 'at-destination';
          migrationArrived = true;
          if (!migrationReturnIssued) {
            const destAgent = destState.world.agents[migrationActor];
            const destStation =
              destination.runtime.manifest.townDefinition?.civ?.trade?.federation
                ?.passengerStationId;
            if (destAgent !== undefined && destAgent.locationId === destStation) {
              const route =
                destination.runtime.manifest.townDefinition?.civ?.trade?.federation?.routes?.find(
                  (entry) => entry.towns.includes(migrationFrom),
                );
              const fareCents =
                route === undefined ? 0 : Math.round(route.distanceKm * route.passenger.farePerKm);
              const bringHomeCents = destAgent.balance - fareCents;
              if (bringHomeCents >= 0) {
                const yuan = Number((bringHomeCents / 100).toFixed(2));
                const back = await script.pickAndDo(migrationTo, migrationActor, {
                  step: '河湾客运站此地菜单结束暂住返回岭口',
                  match: /结束暂住，从客运站返回岭口/u,
                  amount: `${yuan} 元`,
                });
                if (back.ok) {
                  migrationReturnIssued = true;
                  migrationPhase = 'returned';
                }
              }
            }
          }
        }
      }
    }
  };

  try {
    await script.setupHabits();
    let state = recoverCivCoordinator(ledger.records(), townIds);
    const clock = { startsAt: civ.foundedAt, epochMs: civ.epochMs };
    for (let epoch = 0; epoch < epochs; epoch += 1) {
      await scriptedAt(epoch);
      const step = await runCivEpoch({ clock, towns: handles, ledger, state });
      state = step.state;
    }

    // Read-only observatory check: SHA-256 of every file in the civ directory before and after.
    const digestDirectory = (dir: string): Record<string, string> => {
      const out: Record<string, string> = {};
      const buffer = Buffer.allocUnsafe(1 << 20);
      const walk = (current: string) => {
        for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) =>
          a.name < b.name ? -1 : 1,
        )) {
          const full = join(current, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.isFile()) {
            const hash = createHash('sha256');
            const fd = openSync(full, 'r');
            try {
              for (;;) {
                const read = readSync(fd, buffer, 0, buffer.length, null);
                if (read === 0) break;
                hash.update(buffer.subarray(0, read));
              }
            } finally {
              closeSync(fd);
            }
            out[full.slice(dir.length)] = hash.digest('hex');
          }
        }
      };
      walk(dir);
      return out;
    };
    const before = digestDirectory(root);
    const { observeCivilization } = await import('@aivilization/worker');
    const observation = observeCivilization(root, { scorecard: true });
    const after = digestDirectory(root);
    const observatoryReadOnly = JSON.stringify(before) === JSON.stringify(after);

    // Read final town facts: population, deaths, output, trade flows and contracts.
    const summarizeTown = (run: TownRun) => {
      const stateNow = run.runtime.state;
      const present = civPopulationOf(stateNow.world).present;
      let deaths = 0;
      const deathCauses: Record<string, number> = {};
      const output: Record<string, number> = {};
      const factoryOutputs = new Map<string, Record<string, number>>();
      const addOutputs = (
        target: Record<string, number>,
        produced: Readonly<Record<string, number>>,
      ) => {
        for (const [good, quantity] of Object.entries(produced))
          if (typeof quantity === 'number' && quantity > 0)
            target[good] = (target[good] ?? 0) + quantity;
      };
      forEachCommittedRecord(run.root, (commit: OpenSocietyCommit) => {
        for (const event of commit.worldEvents ?? []) {
          const payload = event.payload as Record<string, unknown>;
          if (event.type === 'AgentDied') {
            deaths += 1;
            const cause = typeof payload.cause === 'string' ? payload.cause : 'unknown';
            deathCauses[cause] = (deathCauses[cause] ?? 0) + 1;
          }
          if (event.type === 'CommodityProduced') {
            const produced = (payload.produced as Record<string, number> | undefined) ?? {};
            addOutputs(output, produced);
          }
          if (event.type === 'FactoryBatchStarted') {
            const session = payload.session as
              | {
                  readonly sessionId?: string;
                  readonly evaluation?: {
                    readonly kind?: string;
                    readonly produced?: Record<string, number>;
                    readonly byproducts?: Record<string, number>;
                    readonly evaluation?: { readonly output?: { readonly quantity?: number } };
                  };
                }
              | undefined;
            if (session?.sessionId !== undefined && session.evaluation !== undefined) {
              const made: Record<string, number> = {};
              if (session.evaluation.kind === 'recipe') {
                addOutputs(made, session.evaluation.produced ?? {});
                addOutputs(made, session.evaluation.byproducts ?? {});
              } else if ((session.evaluation.evaluation?.output?.quantity ?? 0) > 0) {
                const id =
                  (payload.session as { readonly source?: { readonly definitionId?: string } })
                    .source?.definitionId ?? 'product';
                made[id] = session.evaluation.evaluation!.output!.quantity!;
              }
              factoryOutputs.set(session.sessionId, made);
            }
          }
          if (event.type === 'FactoryBatchCompleted') {
            const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId : undefined;
            const made = sessionId === undefined ? undefined : factoryOutputs.get(sessionId);
            if (made !== undefined) addOutputs(output, made);
          }
        }
      });
      const tradeState = readInterTownTradeState(stateNow.world);
      const contracts = Object.values(tradeState?.contracts ?? {});
      const completed = contracts.filter(
        (contract) => contract.status === 'arrived' || contract.status === 'settled',
      );
      const goodsCents = completed.reduce((sum, contract) => sum + contract.escrowCents, 0);
      const freightCents = completed.reduce(
        (sum, contract) => sum + (contract.freightCents ?? 0),
        0,
      );
      return {
        townId: run.townId,
        population: present.length,
        alive: present.length,
        deaths,
        deathCauses,
        output,
        m0InitialCents: initialM0[run.townId]!,
        m0FinalCents: stateNow.world.moneySupply,
        trade: {
          offers: Object.keys(tradeState?.offers ?? {}).length,
          completedContracts: completed.length,
          goodsCents,
          freightCents,
          totalCents: goodsCents + freightCents,
          counterparties: [
            ...new Set(
              completed.map((contract) =>
                contract.side === 'buyer' ? contract.sellerTown : contract.buyerTown,
              ),
            ),
          ].sort(),
        },
      };
    };
    const townSummaries = townIds.map((townId) => summarizeTown(towns.get(townId)!));
    const buyerContract = Object.values(
      readInterTownTradeState(towns.get('hewan')!.runtime.state.world)?.contracts ?? {},
    ).find((contract) => contract.side === 'buyer');
    const sellerContract =
      buyerContract === undefined
        ? undefined
        : readInterTownTradeState(towns.get('lingkou')!.runtime.state.world)?.contracts[
            buyerContract.contractId
          ];
    const buyerStatus = buyerContract?.status ?? 'none';
    const sellerStatus = sellerContract?.status ?? 'none';
    const tradeSummary = {
      commodity: buyerContract?.commodity ?? tradeCommodity,
      quantity: buyerContract?.quantity ?? tradeQuantity,
      goodsCents: buyerContract?.escrowCents ?? 0,
      freightCents: buyerContract?.freightCents ?? 0,
      totalCents: buyerContract?.totalCents ?? 0,
      buyerTown: 'hewan',
      sellerTown: 'lingkou',
      buyerEnterpriseId: buyerContract?.buyerEnterpriseId ?? '',
      sellerEnterpriseId: buyerContract?.sellerEnterpriseId ?? '',
      buyerStatus,
      sellerStatus,
      completed: buyerStatus === 'arrived' && sellerStatus === 'settled',
    };
    const governance = townIds.map((townId) => {
      const work = script.governance.get(townId)!;
      const stateNow = towns.get(townId)!.runtime.state;
      const caseStatus =
        work.caseId === undefined ? undefined : stateNow.agreements?.cases[work.caseId]?.status;
      return {
        townId,
        mayorId: work.mayorId ?? '',
        judgeId: work.judgeId ?? '',
        builder: work.builder ?? '',
        parcelId: work.parcelId,
        landGranted: work.landGranted,
        permitGranted: work.permitGranted,
        constructionCompleted: work.constructionCompleted,
        builtLocationId: work.builtLocationId ?? '',
        movedIn: work.movedIn,
        caseId: work.caseId ?? '',
        caseStatus: caseStatus ?? 'none',
        caseFiled: work.caseFiled,
        caseRuled: work.caseRuled && caseStatus === 'ruled',
        officeSeatsResidentHeld: work.seatsVerified,
      };
    });
    const migrationReturned =
      migrationActor !== undefined &&
      presentIn(towns.get(migrationFrom)!.runtime.state, migrationActor) &&
      !presentIn(towns.get(migrationTo)!.runtime.state, migrationActor);
    const migration = {
      actorId: migrationActor ?? '',
      fromTown: migrationFrom,
      toTown: migrationTo,
      departed: script.steps.some(
        (entry) => entry.step === '客运站此地菜单暂住迁往河湾' && entry.ok,
      ),
      arrived: migrationArrived,
      returned: migrationReturned,
    };
    return {
      root,
      epochs,
      steps: resultSteps(),
      towns: townSummaries,
      tradeSummary,
      migration,
      gazette: gazetteRead,
      observatoryReadOnly,
      conservation: {
        verified: observation.lamps.CV5 === 'ok',
        failures: [...(observation.details.CV5 ?? [])],
      },
      governance,
    };
  } finally {
    for (const town of towns.values()) {
      try {
        town.runtime.close();
      } catch {
        // ignore close failure after a failed run
      }
    }
  }
}
