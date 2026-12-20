/**
 * Valve 1: Base raw-material supply floor and deterministic external demand waves.
 *
 * Uses `createSeededRandom(seed + periodIndex)` for 100% replayable cycles. When a town runs a
 * sustained net external deficit while `outsideScale > 0`, the valve activates market-based
 * anti-deflation rebalance: it boosts external purchase quotas and export price elasticity for
 * local goods so businesses earn outflow cash back through real trade — never printing money into
 * resident wallets.
 *
 * Hard anti-pump invariant: `waveExportPriceCents <= Math.floor(importUnitPriceCents * 0.98)`
 * (unless base export already exceeds that, never increasing above import), so no actor can buy
 * from the port and immediately resell to the same port for a risk-free profit.
 */
import {
  portDayOf,
  portDepthRemaining,
  portReferencePriceAt,
  portUnitPrice,
  type PortExportOverride,
} from '@aivilization/economy';
import { createSeededRandom } from '@aivilization/sim-core';
import {
  currentPortDepthUsage,
  outsidePortV3SeedOf,
  outsidePortV3TermsOf,
} from '../outsidePortV3Commands';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { computeOutsideBalanceOfPayments, type OutsideBalanceOfPayments } from './bopFold';
import {
  BASE_INDUSTRIAL_RAW_MATERIALS,
  DEMAND_WAVE_THEMES,
  resolveOutsideWorldNodeConfig,
  type OutsideWorldNodeConfig,
} from './config';

const toYuan = (cents: number): number => Math.round(cents) / 100;
const round2 = (n: number): number => Math.round(n * 100) / 100;
const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

export type RawMaterialFloorItem = {
  readonly commodity: string;
  readonly dailyFloorQuota: number;
  readonly remainingToday: number;
  readonly importUnitPriceYuan: number;
};

export type DemandWaveItem = {
  readonly waveId: string;
  readonly themeId: string;
  readonly label: string;
  readonly commodity: string;
  readonly quotaMultiplier: number;
  readonly exportQuotaToday: number;
  readonly remainingExportToday: number;
  readonly baseExportPriceCents: number;
  readonly waveExportPriceCents: number;
  readonly importUnitPriceCents: number;
  readonly baseExportPriceYuan: number;
  readonly waveExportPriceYuan: number;
  readonly priceBonusPct: number;
  readonly validUntil: number;
};

export type OutsideDemandWavesSnapshot = {
  readonly active: boolean;
  readonly outsideScale: number;
  readonly periodIndex: number;
  readonly periodStartAt: number;
  readonly validUntil: number;
  readonly rebalanceActive: boolean;
  readonly rebalanceBoostFactor: number;
  readonly rebalancePriceBonusPct: number;
  readonly rawMaterialFloor: readonly RawMaterialFloorItem[];
  readonly demandWaves: readonly DemandWaveItem[];
};

const RAW_SET = new Set<string>(BASE_INDUSTRIAL_RAW_MATERIALS);

export function computeOutsideDemandWaves(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly config: OutsideWorldNodeConfig;
  readonly bop: OutsideBalanceOfPayments;
}): OutsideDemandWavesSnapshot {
  const { state, manifest, config, bop } = input;
  const now = state.world.clock.now;
  const periodIndex = Math.floor(Math.max(0, now) / config.wavePeriodMs);
  const periodStartAt = periodIndex * config.wavePeriodMs;
  const validUntil = periodStartAt + config.wavePeriodMs;

  if (config.outsideScale <= 0) {
    return {
      active: false,
      outsideScale: 0,
      periodIndex,
      periodStartAt,
      validUntil,
      rebalanceActive: false,
      rebalanceBoostFactor: 1,
      rebalancePriceBonusPct: 0,
      rawMaterialFloor: [],
      demandWaves: [],
    };
  }

  const portTerms = outsidePortV3TermsOf(manifest) ?? manifest.townDefinition?.w1?.port;
  if (portTerms === undefined) {
    return {
      active: false,
      outsideScale: config.outsideScale,
      periodIndex,
      periodStartAt,
      validUntil,
      rebalanceActive: false,
      rebalanceBoostFactor: 1,
      rebalancePriceBonusPct: 0,
      rawMaterialFloor: [],
      demandWaves: [],
    };
  }

  const seed = outsidePortV3SeedOf(manifest);
  const day = portDayOf(now);
  const usage = currentPortDepthUsage(state);

  // Market-based anti-deflation rebalance triggered only by sustained net external deficit.
  const recentNet = bop.last24h.netBalanceYuan;
  const lifetimeNet = bop.lifetime.netBalanceYuan;
  const effectiveDeficit = Math.max(
    recentNet < -config.deficitThresholdYuan ? -recentNet : 0,
    lifetimeNet < -config.deficitThresholdYuan * 2 ? -lifetimeNet / 2 : 0,
  );
  const rebalanceActive = effectiveDeficit > 0 && config.outsideScale > 0;
  const deficitSeverity = rebalanceActive
    ? clamp01(effectiveDeficit / Math.max(1, config.deficitThresholdYuan * 4))
    : 0;
  const scaleWeight = Math.min(1, config.outsideScale);
  const rebalanceBoostFactor = round2(
    1 + deficitSeverity * (config.maxDeficitExportBoost - 1) * scaleWeight,
  );
  const rebalancePriceBonus = deficitSeverity * config.maxDeficitPriceElasticity * scaleWeight;

  // Base industrial raw-material floor quotas scaled by outsideScale.
  const rawMaterialFloor: RawMaterialFloorItem[] = [];
  for (const good of portTerms.goods) {
    if (!RAW_SET.has(good.commodity)) continue;
    const dailyFloorQuota = Math.max(0, Math.round(good.dailyImportDepth * config.outsideScale));
    if (dailyFloorQuota <= 0) continue;
    const refPrice = portReferencePriceAt(good, seed, day);
    const importUnitPrice = portUnitPrice(portTerms, good, 'import', refPrice);
    const remainingRaw = Math.max(0, Math.floor(portDepthRemaining(good, 'import', usage)));
    rawMaterialFloor.push({
      commodity: good.commodity,
      dailyFloorQuota,
      remainingToday: Math.min(dailyFloorQuota, remainingRaw),
      importUnitPriceYuan: toYuan(importUnitPrice),
    });
  }

  // Deterministic demand waves: pick 2 themes per cycle (3 when under deficit rebalance).
  const rng = createSeededRandom(`${seed}:outside-world-node-wave:${periodIndex}`);
  const goodMap = new Map(portTerms.goods.map((g) => [g.commodity, g]));
  const eligibleThemes = DEMAND_WAVE_THEMES.filter((theme) =>
    theme.commodities.some((c) => goodMap.has(c)),
  );
  const shuffled = [...eligibleThemes];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng.nextFloat() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
  }
  const activeCount = Math.min(shuffled.length, rebalanceActive ? 3 : 2);
  const pickedThemes = shuffled.slice(0, activeCount);

  const demandWaves: DemandWaveItem[] = [];
  const seenCommodities = new Set<string>();
  for (const theme of pickedThemes) {
    const jitter = 0.92 + rng.nextFloat() * 0.16; // deterministic [0.92, 1.08]
    for (const commodity of theme.commodities) {
      if (seenCommodities.has(commodity)) continue;
      const good = goodMap.get(commodity);
      if (good === undefined) continue;
      seenCommodities.add(commodity);

      const refPrice = portReferencePriceAt(good, seed, day);
      const baseExportCents = Math.round(portUnitPrice(portTerms, good, 'export', refPrice));
      const importCents = Math.round(portUnitPrice(portTerms, good, 'import', refPrice));
      const bonus = theme.basePriceBonus * jitter + rebalancePriceBonus;
      // Strict anti-arbitrage ceiling: wave export price can NEVER exceed 98% of import price.
      const antiArbitrageCap = Math.max(baseExportCents, Math.floor(importCents * 0.98));
      const waveExportCents = Math.min(antiArbitrageCap, Math.round(baseExportCents * (1 + bonus)));
      const effectiveBonusPct =
        baseExportCents > 0
          ? round2(((waveExportCents - baseExportCents) / baseExportCents) * 100)
          : 0;
      const quotaMultiplier = round2(
        theme.baseQuotaMultiplier * jitter * rebalanceBoostFactor * config.outsideScale,
      );
      const exportQuotaToday = Math.max(0, Math.round(good.dailyExportDepth * quotaMultiplier));
      const remainingBase = Math.max(0, Math.floor(portDepthRemaining(good, 'export', usage)));
      // When demand wave boosts quota beyond base depth, allow up to the wave quota minus used.
      const usedToday = Math.max(0, Math.floor(good.dailyExportDepth) - remainingBase);
      const remainingExportToday = Math.max(0, exportQuotaToday - usedToday);

      demandWaves.push({
        waveId: `wave:${periodIndex}:${theme.id}:${commodity}`,
        themeId: theme.id,
        label: theme.label,
        commodity,
        quotaMultiplier,
        exportQuotaToday,
        remainingExportToday,
        baseExportPriceCents: baseExportCents,
        waveExportPriceCents: waveExportCents,
        importUnitPriceCents: importCents,
        baseExportPriceYuan: toYuan(baseExportCents),
        waveExportPriceYuan: toYuan(waveExportCents),
        priceBonusPct: effectiveBonusPct,
        validUntil,
      });
    }
  }

  return {
    active: demandWaves.length > 0 || rawMaterialFloor.length > 0,
    outsideScale: config.outsideScale,
    periodIndex,
    periodStartAt,
    validUntil,
    rebalanceActive,
    rebalanceBoostFactor,
    rebalancePriceBonusPct: round2(rebalancePriceBonus * 100),
    rawMaterialFloor,
    demandWaves,
  };
}

/**
 * Computes active per-commodity export overrides for `outsidePort` execution from the town's
 * current demand waves. Returns `undefined` when `outsideScale <= 0` or no wave actually boosts
 * price or daily depth above baseline (zero behavior change on inactive/retired towns).
 */
export function activeExportOverridesForState(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  configOverride?: Partial<OutsideWorldNodeConfig>,
): Readonly<Record<string, PortExportOverride>> | undefined {
  const config = resolveOutsideWorldNodeConfig(manifest, configOverride);
  if (config.outsideScale <= 0) return undefined;
  const portTerms = outsidePortV3TermsOf(manifest) ?? manifest.townDefinition?.w1?.port;
  if (portTerms === undefined) return undefined;
  const bop = computeOutsideBalanceOfPayments(state);
  const waves = computeOutsideDemandWaves({ state, manifest, config, bop });
  if (!waves.active || waves.demandWaves.length === 0) return undefined;
  const baseDepthByGood = new Map(portTerms.goods.map((g) => [g.commodity, g.dailyExportDepth]));
  const overrides: Record<string, PortExportOverride> = {};
  for (const wave of waves.demandWaves) {
    const baseDepth = baseDepthByGood.get(wave.commodity) ?? 0;
    const boostsPrice = wave.waveExportPriceCents > wave.baseExportPriceCents;
    const boostsDepth = wave.exportQuotaToday > baseDepth;
    if (!boostsPrice && !boostsDepth) continue;
    overrides[wave.commodity] = {
      unitPriceCents: wave.waveExportPriceCents,
      dailyDepth: Math.max(baseDepth, wave.exportQuotaToday),
    };
  }
  return Object.keys(overrides).length === 0 ? undefined : overrides;
}
