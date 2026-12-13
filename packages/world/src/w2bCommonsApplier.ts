/**
 * The W2b commons family (Track C2).
 *
 * It folds the committed natural-stock facts into the optional sidecar: the stock ledger, the
 * surveyor readings and the metered licences and measurements. It does not run the law, label an
 * over-quota measurement a violation or sanction anyone; the handlers ran the law and the
 * adjudicator handles a deposit. Legacy towns never apply one of these facts and keep no sidecar.
 */
import {
  applyMeteredAccessLicensed,
  applyMeteredAccessMeasured,
  applyNaturalStockSettled,
  assertCommonsAccessRule,
  EMPTY_METERED_ACCESS_LEDGER,
  type NaturalStockLedger,
} from '@aivilization/premises';
import type { NaturalStockSurvey } from '@aivilization/economy';
import { registerWorldEventApplier } from './applierRegistry';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { applyW2bTransfer } from './w2bAccounts';
import {
  readW2bProjection,
  writeW2bProjection,
  type W2bCommonsState,
  type W2bProjectionState,
} from './w2bSidecar';

function emptyCommons(): W2bCommonsState {
  return { stock: {}, access: EMPTY_METERED_ACCESS_LEDGER, surveys: {} };
}

export function applyW2bCommonsEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (
    event.type !== 'NaturalStockSettled' &&
    event.type !== 'NaturalStockSurveyed' &&
    event.type !== 'MeteredAccessLicensed' &&
    event.type !== 'MeteredAccessMeasured' &&
    event.type !== 'CommonsAccessRuleSet'
  )
    return undefined;
  const sidecar = readW2bProjection(projection) ?? {};
  const commons = sidecar.commons ?? emptyCommons();
  let next: W2bCommonsState;
  switch (event.type) {
    case 'NaturalStockSettled': {
      const payload = event.payload;
      const stock: NaturalStockLedger = applyNaturalStockSettled(commons.stock, payload);
      if (stock === commons.stock) {
        const key = `${payload.parcelId}/${payload.commodity}`;
        next = {
          ...commons,
          stock: {
            ...commons.stock,
            [key]: {
              parcelId: payload.parcelId,
              commodity: payload.commodity,
              lawId: '',
              stock: payload.stock,
            },
          },
        };
      } else next = { ...commons, stock };
      next = {
        ...next,
        settledAt: {
          ...(commons.settledAt ?? {}),
          [`${payload.parcelId}/${payload.commodity}`]: payload.at,
        },
      };
      break;
    }
    case 'NaturalStockSurveyed': {
      const survey: NaturalStockSurvey = event.payload.survey;
      next = { ...commons, surveys: { ...commons.surveys, [survey.surveyId]: survey } };
      break;
    }
    case 'MeteredAccessLicensed':
      next = {
        ...commons,
        access: applyMeteredAccessLicensed(commons.access, event.payload.license),
      };
      break;
    case 'MeteredAccessMeasured':
      next = {
        ...commons,
        access: applyMeteredAccessMeasured(commons.access, event.payload.measurement),
      };
      break;
    case 'CommonsAccessRuleSet': {
      const { rule } = event.payload;
      assertCommonsAccessRule(rule);
      next = {
        ...commons,
        rules: { ...(commons.rules ?? {}), [rule.parcelId]: rule },
      };
      break;
    }
    default:
      return undefined;
  }
  const state: W2bProjectionState = { ...sidecar, commons: next };
  const updated = writeW2bProjection(projection, state);
  if (event.type === 'MeteredAccessLicensed' && event.payload.transaction !== undefined)
    return applyW2bTransfer(updated, event.payload.transaction, 'MeteredAccessLicensed');
  return updated;
}

registerWorldEventApplier(applyW2bCommonsEvent);
