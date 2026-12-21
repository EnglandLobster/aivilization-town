/**
 * Compact read-side projections attached to `query_table( topic= "market" )` and `query_table( topic= "gov" )`.
 * Zero mutation, zero wall clock, zero truncation.
 */
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { computeOutsideBalanceOfPayments } from './bopFold';
import { resolveOutsideWorldNodeConfig, type OutsideWorldNodeConfig } from './config';
import { computeOutsideDemandWaves } from './demandWaves';
import { computePopulationValve } from './populationValve';

export function buildOutsideWorldSnapshot(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  configOverride?: Partial<OutsideWorldNodeConfig>,
) {
  const config = resolveOutsideWorldNodeConfig(manifest, configOverride);
  const bop = computeOutsideBalanceOfPayments(state);
  const waves = computeOutsideDemandWaves({ state, manifest, config, bop });
  const populationValve = computePopulationValve({ state, manifest, config, waves });
  return { config, bop, waves, populationValve };
}

/** Market-side view: active external demand waves, raw-material floors, and concise BoP status. */
export function outsideWorldMarketView(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  configOverride?: Partial<OutsideWorldNodeConfig>,
) {
  const { config, bop, waves } = buildOutsideWorldSnapshot(state, manifest, configOverride);
  return {
    version: config.version,
    outsideScale: config.outsideScale,
    active: waves.active,
    rebalanceActive: waves.rebalanceActive,
    rebalanceBoostFactor: waves.rebalanceBoostFactor,
    rebalancePriceBonusPct: waves.rebalancePriceBonusPct,
    periodIndex: waves.periodIndex,
    demandWaves: waves.demandWaves.map((w) => ({
      waveId: w.waveId,
      label: w.label,
      commodity: w.commodity,
      quotaMultiplier: w.quotaMultiplier,
      exportQuotaToday: w.exportQuotaToday,
      remainingExportToday: w.remainingExportToday,
      baseExportPriceYuan: w.baseExportPriceYuan,
      waveExportPriceYuan: w.waveExportPriceYuan,
      priceBonusPct: w.priceBonusPct,
    })),
    rawMaterialFloor: waves.rawMaterialFloor,
    balanceOfPayments: {
      exportInflowYuan: bop.exportInflowYuan,
      visitorSpendInflowYuan: bop.visitorSpendInflowYuan,
      outworkRemittanceInflowYuan: bop.outworkRemittanceInflowYuan,
      fiscalTransferInflowYuan: bop.fiscalTransferInflowYuan,
      importOutflowYuan: bop.importOutflowYuan,
      netBalanceYuan: bop.netBalanceYuan,
      reconciled: bop.reconciled,
    },
  };
}

/** Gov-side view: full macro Balance of Payments (lifetime + last24h) and population valve. */
export function outsideWorldGovView(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  configOverride?: Partial<OutsideWorldNodeConfig>,
) {
  const { config, bop, waves, populationValve } = buildOutsideWorldSnapshot(
    state,
    manifest,
    configOverride,
  );
  return {
    version: config.version,
    outsideScale: config.outsideScale,
    active: waves.active || populationValve.active,
    rebalanceActive: waves.rebalanceActive,
    rebalanceBoostFactor: waves.rebalanceBoostFactor,
    rebalancePriceBonusPct: waves.rebalancePriceBonusPct,
    activeWaveCount: waves.demandWaves.length,
    populationValve,
    balanceOfPayments: bop,
  };
}
