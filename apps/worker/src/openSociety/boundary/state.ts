import { emptyBoundaryFlowFold, type BalanceOfPaymentsSource } from '@aivilization/economy';
import { digest } from '../jsonCommitments';
import type { OpenSocietyManifest } from '../types';
import { BALANCE_OF_PAYMENTS_POLICY, type BalanceOfPaymentsPolicy } from './policy';
import type { BalanceOfPaymentsState } from './types';

function definitionSource(manifest: OpenSocietyManifest): {
  definitionId?: string;
  definitionDigest?: string;
} {
  const reference = manifest.provenance.townDefinition;
  if (reference === undefined) return {};
  const at = reference.lastIndexOf('@');
  if (at <= 0 || at === reference.length - 1) return {};
  return {
    definitionId: reference.slice(0, at),
    definitionDigest: reference.slice(at + 1),
  };
}

function currencyOf(manifest: OpenSocietyManifest): string {
  const policy = manifest.worldPolicies as { readonly currencyUnit?: unknown };
  const unit = policy.currencyUnit;
  return typeof unit === 'string' && unit.trim().length > 0 ? unit : 'credit';
}

/** The initial (empty) sub-projection: founding balances are the manifest's baseline, not flows. */
export function initialBalanceOfPayments(
  manifest: OpenSocietyManifest,
  policy: BalanceOfPaymentsPolicy = BALANCE_OF_PAYMENTS_POLICY,
): BalanceOfPaymentsState {
  const clock = manifest.initialWorld.clock.now;
  const source: BalanceOfPaymentsSource = {
    simulationId: manifest.simulationId,
    seed: manifest.seed,
    manifestDigest: digest(manifest),
    ...definitionSource(manifest),
  };
  return {
    policy,
    source,
    currency: currencyOf(manifest),
    window: { from: clock, to: clock },
    fold: emptyBoundaryFlowFold(),
    moneySupplyChange: 0,
  };
}
