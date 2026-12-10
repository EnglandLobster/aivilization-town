/**
 * W3 block Ⅱ's world-event family: composite artifacts, patents, formats, permits, construction,
 * land grants, property and mortgages (RFC W3 §4 D9–D10).
 *
 * Every fact here was decided by a block Ⅱ handler before it was committed; the applier only binds
 * the committed values to the optional `w3Property` slice, moves the balanced transactions and the
 * goods the facts name, and re-asserts the invariants a malformed journal could break (one holder
 * per property, no transfer past a lien, materials split into built stock or waste, no money
 * minted). Every other event returns `undefined` for the next family, so a town with the six keys
 * off replays byte-for-byte as before.
 */
import {
  emptyFranchiseSignBoard,
  withFranchiseSign,
  withFranchiseSignWithdrawn,
} from '@aivilization/commerce';
import {
  emptyMortgageLedger,
  withMortgageDefaulted,
  withMortgageEnforced,
  withMortgageInstallmentPaid,
  withMortgageIssued,
  withMortgageSettledByAuction,
} from '@aivilization/credit';
import {
  emptyCompositeRegistry,
  emptyFormatLedger,
  emptyPatentLedger,
  withCompositeRefusal,
  withFormatTemplate,
  withFranchiseAgreement,
  withFranchiseRoyalty,
  withPatentExpired,
  withPatentGrant,
  withPatentLicense,
  withPatentRoyalty,
  withPatentSuit,
  withRegisteredComposite,
} from '@aivilization/knowledge';
import { constructionLedgerConserves } from '@aivilization/materials';
import {
  assertDevelopmentPermit,
  assertLandGrant,
  emptyBuiltStockLedger,
  emptyPropertyRegistry,
  withPropertyLien,
  withRegisteredProperty,
  withTransferredProperty,
  withoutPropertyLien,
  type PropertyLienKind,
} from '@aivilization/premises';
import type { AccountingTransaction } from '@aivilization/economy';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';
import {
  adjustAgentInventory,
  applyW3PropertyTransfer,
  w3PropertyStateOf,
  writeW3PropertyProjection,
  type W3PropertyState,
} from './w3PropertyApplierState';
import type {
  CompositeProducedPayload,
  ConstructionCompletedPayload,
  ConstructionStartedPayload,
  FranchiseRoyaltyPaidPayload,
  PatentRoyaltyPaidPayload,
  PatentSuitFiledPayload,
  PatentSuitRuledPayload,
  W3CompositeRefusedPayload,
  W3CompositeRegisteredPayload,
  W3FormatTemplateRegisteredPayload,
  W3LandGrantedPayload,
  W3MortgageIssuedPayload,
  W3PropertyRegisteredPayload,
  W3PropertyTransferredPayload,
} from './w3PropertyEvents';
import type { W3EventPayloadByType } from './w3Events';

const update = (
  projection: WorldProjection,
  change: (state: W3PropertyState) => W3PropertyState,
): WorldProjection => writeW3PropertyProjection(projection, change(w3PropertyStateOf(projection)));

const withTransaction = (
  projection: WorldProjection,
  transaction: AccountingTransaction | undefined,
  eventType: string,
): WorldProjection =>
  transaction === undefined
    ? projection
    : applyW3PropertyTransfer(projection, transaction, eventType);

const sumGoods = (goods: Readonly<Record<string, number>>, sign: 1 | -1) =>
  Object.fromEntries(
    Object.entries(goods).map(([commodity, quantity]) => [commodity, sign * quantity]),
  );

function applyConstructionCompleted(
  projection: WorldProjection,
  payload: ConstructionCompletedPayload,
): WorldProjection {
  const state = w3PropertyStateOf(projection);
  const construction = state.construction;
  const open = construction?.open[payload.ledger.processId];
  if (construction === undefined || open === undefined)
    throw new Error(`construction-not-open:${payload.ledger.processId}`);
  if (!constructionLedgerConserves(payload.ledger))
    throw new Error(`construction-material-not-conserved:${payload.ledger.processId}`);
  // Every unit that left the builder at the start is accounted for: built stock or waste.
  for (const [commodity, quantity] of Object.entries(open.materials))
    if (Math.abs((payload.ledger.materialInByCommodity[commodity] ?? 0) - quantity) > 1e-9)
      throw new Error(`construction-ledger-mismatch:${commodity}`);
  const waste = { ...construction.waste };
  for (const [commodity, quantity] of Object.entries(payload.ledger.wasteByCommodity))
    waste[commodity] = Math.round(((waste[commodity] ?? 0) + quantity) * 1e9) / 1e9;
  const { [payload.ledger.processId]: _closed, ...stillOpen } = construction.open;
  void _closed;
  let next = writeW3PropertyProjection(projection, {
    ...state,
    construction: {
      ...construction,
      open: stillOpen,
      completed: { ...construction.completed, [payload.ledger.processId]: payload.ledger },
      waste,
    },
  });
  // The first construction of a town opens the built-stock ledger with the definition's law (the
  // law travels in the fact, so a replay opens the same ledger); a parcel the ledger does not know
  // yet gets its committed area as its ceiling.
  const premises = next.premises;
  if (premises === undefined) throw new Error('construction-needs-premises');
  let ledger = premises.builtStock;
  if (ledger === undefined) {
    if (payload.openLedger === undefined) throw new Error('construction-ledger-not-open');
    ledger = emptyBuiltStockLedger(payload.openLedger.law, {});
  }
  if (ledger.parcelAreaM2[payload.ledger.parcelId] === undefined)
    ledger = {
      ...ledger,
      parcelAreaM2: { ...ledger.parcelAreaM2, [payload.ledger.parcelId]: payload.parcelAreaSqm },
    };
  next = { ...next, premises: { ...premises, builtStock: ledger } };
  return next;
}

export function applyW3PropertyEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  const type = event.type as string;
  const payload = event.payload as unknown;
  switch (type) {
    // --- composite invention ---------------------------------------------------------------
    case 'CompositeInventionRegistered': {
      const p = payload as W3CompositeRegisteredPayload;
      const next = update(projection, (state) => ({
        ...state,
        composites: withRegisteredComposite(state.composites ?? emptyCompositeRegistry(), {
          version: 'composite-invention-v1',
          spec: p.specification,
          contentHash: p.specification.specificationId.slice('composite:'.length),
          registrantId: p.registrantId,
          quantities: p.quantities,
          reading: p.reading,
          ...(p.label === undefined ? {} : { label: p.label }),
        }),
      }));
      return withTransaction(next, p.transaction, type);
    }
    case 'CompositeInventionRefused': {
      const p = payload as W3CompositeRefusedPayload;
      return update(projection, (state) => ({
        ...state,
        composites: withCompositeRefusal(state.composites ?? emptyCompositeRegistry(), {
          specificationId: p.specificationId,
          registrantId: p.registrantId ?? '',
          ruleId: p.ruleId,
          reason: p.reason,
          at: p.at,
        }),
      }));
    }
    case 'CompositeProduced': {
      const p = payload as CompositeProducedPayload;
      let next = adjustAgentInventory(projection, p.producerId, sumGoods(p.inputs, -1), type);
      next = adjustAgentInventory(next, p.producerId, { [p.outputCommodity]: p.quantity }, type);
      return update(next, (state) => {
        const runs = state.production?.runs ?? {};
        if (runs[p.runId] !== undefined) throw new Error(`composite-run-duplicate:${p.runId}`);
        return { ...state, production: { runs: { ...runs, [p.runId]: p } } };
      });
    }
    // --- patents -------------------------------------------------------------------------------
    case 'PatentGranted': {
      const p = payload as W3EventPayloadByType['PatentGranted'];
      const next = update(projection, (state) => ({
        ...state,
        patents: withPatentGrant(state.patents ?? emptyPatentLedger(), p.grant),
      }));
      return withTransaction(next, p.transaction, type);
    }
    case 'PatentExpired': {
      const p = payload as W3EventPayloadByType['PatentExpired'];
      return update(projection, (state) => ({
        ...state,
        patents: withPatentExpired(state.patents ?? emptyPatentLedger(), p.patentId, p.at),
      }));
    }
    case 'PatentLicensed': {
      const p = payload as W3EventPayloadByType['PatentLicensed'];
      const next = update(projection, (state) => ({
        ...state,
        patents: withPatentLicense(state.patents ?? emptyPatentLedger(), p.license),
      }));
      return withTransaction(next, p.transaction, type);
    }
    case 'PatentRoyaltyPaid': {
      const p = payload as PatentRoyaltyPaidPayload;
      const next = update(projection, (state) => ({
        ...state,
        patents: withPatentRoyalty(
          state.patents ?? emptyPatentLedger(),
          p.licenseId,
          p.units,
          p.amount,
        ),
      }));
      return withTransaction(next, p.transaction, type);
    }
    case 'PatentSuitFiled': {
      const p = payload as PatentSuitFiledPayload;
      return update(projection, (state) => {
        const patents = state.patents ?? emptyPatentLedger();
        if (patents.suits[p.suit.suitId] !== undefined)
          throw new Error(`patent-suit-duplicate:${p.suit.suitId}`);
        return { ...state, patents: withPatentSuit(patents, p.suit) };
      });
    }
    case 'PatentSuitRuled': {
      const p = payload as PatentSuitRuledPayload;
      const next = update(projection, (state) => {
        const patents = state.patents ?? emptyPatentLedger();
        if (patents.suits[p.suit.suitId]?.status !== 'filed')
          throw new Error(`patent-suit-not-filed:${p.suit.suitId}`);
        return { ...state, patents: withPatentSuit(patents, p.suit) };
      });
      return withTransaction(next, p.transaction, type);
    }
    // --- formats and franchise -----------------------------------------------------------------
    case 'FormatTemplateRegistered': {
      const p = payload as W3FormatTemplateRegisteredPayload;
      const next = update(projection, (state) => ({
        ...state,
        formats: withFormatTemplate(state.formats ?? emptyFormatLedger(), {
          ...p.template,
          registrantId: p.registrantId,
        }),
      }));
      return withTransaction(next, p.transaction, type);
    }
    case 'FranchiseAgreed': {
      const p = payload as W3EventPayloadByType['FranchiseAgreed'];
      const next = update(projection, (state) => ({
        ...state,
        formats: withFranchiseAgreement(state.formats ?? emptyFormatLedger(), p.agreement),
      }));
      return withTransaction(next, p.transaction, type);
    }
    case 'FranchiseRoyaltyPaid': {
      const p = payload as FranchiseRoyaltyPaidPayload;
      const next = update(projection, (state) => ({
        ...state,
        formats: withFranchiseRoyalty(
          state.formats ?? emptyFormatLedger(),
          p.agreementId,
          p.sales,
          p.royalty,
        ),
      }));
      return withTransaction(next, p.transaction, type);
    }
    case 'FranchiseSignPosted': {
      const p = payload as W3EventPayloadByType['FranchiseSignPosted'];
      return update(projection, (state) => ({
        ...state,
        signs: withFranchiseSign(
          state.signs ?? emptyFranchiseSignBoard(),
          p.sign,
          p.sign.validFrom,
        ),
      }));
    }
    case 'FranchiseSignWithdrawn': {
      const p = payload as W3EventPayloadByType['FranchiseSignWithdrawn'];
      return update(projection, (state) => ({
        ...state,
        signs: withFranchiseSignWithdrawn(state.signs ?? emptyFranchiseSignBoard(), p.signId, p.at),
      }));
    }
    // --- permits and construction ----------------------------------------------------------------
    case 'DevelopmentPermitApplied':
    case 'DevelopmentPermitDecided': {
      const p = payload as W3EventPayloadByType['DevelopmentPermitApplied'];
      assertDevelopmentPermit(p.permit);
      return update(projection, (state) => {
        const permits = state.permits ?? {};
        const before = permits[p.permit.permitId];
        if (type === 'DevelopmentPermitApplied' && before !== undefined)
          throw new Error(`permit-duplicate:${p.permit.permitId}`);
        if (type === 'DevelopmentPermitDecided' && before?.status !== 'applied')
          throw new Error(`permit-not-pending:${p.permit.permitId}`);
        return { ...state, permits: { ...permits, [p.permit.permitId]: p.permit } };
      });
    }
    case 'ConstructionStarted': {
      const p = payload as ConstructionStartedPayload;
      const next = adjustAgentInventory(projection, p.builderId, sumGoods(p.materials, -1), type);
      return update(next, (state) => {
        const construction = state.construction ?? { open: {}, completed: {}, waste: {} };
        if (construction.open[p.processId] !== undefined || construction.completed[p.processId])
          throw new Error(`construction-duplicate:${p.processId}`);
        if (p.permitId !== undefined && construction.usedPermits?.[p.permitId] !== undefined)
          throw new Error(`construction-permit-reused:${p.permitId}`);
        return {
          ...state,
          construction: {
            ...construction,
            open: { ...construction.open, [p.processId]: p },
            ...(p.permitId === undefined
              ? {}
              : { usedPermits: { ...construction.usedPermits, [p.permitId]: p.processId } }),
          },
        };
      });
    }
    case 'ConstructionCompleted':
      return applyConstructionCompleted(projection, payload as ConstructionCompletedPayload);
    // --- land grants and the land fund ------------------------------------------------------------
    case 'LandGranted': {
      const p = payload as W3LandGrantedPayload;
      assertLandGrant(p.grant);
      const next = update(projection, (state) => {
        const grants = state.landGrants ?? {};
        if (grants[p.grant.parcelId] !== undefined)
          throw new Error(`land-already-granted:${p.grant.parcelId}`);
        return { ...state, landGrants: { ...grants, [p.grant.parcelId]: p.grant } };
      });
      // The price only ever goes to the land fund: the grant says so and the transaction must too.
      const fundAccount = `public-service:${p.landFundAccountId}`;
      const toFund = p.transaction.entries
        .filter((entry) => entry.account.accountId === fundAccount)
        .reduce((sum, entry) => sum + entry.amount, 0);
      if (Math.abs(toFund - p.grant.price) > 1e-9)
        throw new Error(`land-grant-price-not-to-fund:${p.grant.grantId}`);
      return applyW3PropertyTransfer(next, p.transaction, type);
    }
    // --- property registry and liens -------------------------------------------------------------
    case 'PropertyRegistered': {
      const p = payload as W3PropertyRegisteredPayload;
      return update(projection, (state) => ({
        ...state,
        property: withRegisteredProperty(
          state.property ?? emptyPropertyRegistry(),
          p.record,
          p.price,
        ),
      }));
    }
    case 'PropertyTransferred': {
      const p = payload as W3PropertyTransferredPayload;
      const state = w3PropertyStateOf(projection);
      const registry = state.property ?? emptyPropertyRegistry();
      const before = registry.records[p.transfer.propertyId];
      if (before === undefined) throw new Error(`property-unknown:${p.transfer.propertyId}`);
      if (before.holderId !== p.transfer.sellerId)
        throw new Error(`property-seller-not-holder:${p.transfer.propertyId}`);
      if (p.enforcement === undefined && before.liens.length > 0)
        throw new Error(`property-lien-blocks-transfer:${p.transfer.propertyId}`);
      if (p.record.holderId !== p.transfer.buyerId || p.record.liens.length > 0)
        throw new Error(`property-transfer-record:${p.transfer.propertyId}`);
      let mortgages = state.mortgages;
      if (p.enforcement !== undefined) {
        mortgages = withMortgageSettledByAuction(
          mortgages ?? emptyMortgageLedger(),
          p.enforcement.mortgageId,
          {
            salePrice: p.transfer.price,
            toLender: p.enforcement.toLender,
            toOwner: p.enforcement.toOwner,
            shortfall: p.enforcement.shortfall,
            at: p.transfer.at,
          },
        );
      }
      const next = writeW3PropertyProjection(projection, {
        ...state,
        property: withTransferredProperty(registry, p.record, {
          price: p.transfer.price,
          at: p.transfer.at,
          factId: p.transfer.transferId,
        }),
        ...(mortgages === undefined ? {} : { mortgages }),
      });
      return applyW3PropertyTransfer(next, p.transaction, type);
    }
    case 'PropertyLienRegistered': {
      const p = payload as W3EventPayloadByType['PropertyLienRegistered'];
      return update(projection, (state) => ({
        ...state,
        property: withPropertyLien(state.property ?? emptyPropertyRegistry(), p.propertyId, {
          lienId: p.lienId,
          kind: p.kind as PropertyLienKind,
          holderId: p.holderId,
          amount: p.amount,
        }),
      }));
    }
    case 'PropertyLienReleased': {
      const p = payload as W3EventPayloadByType['PropertyLienReleased'];
      return update(projection, (state) => ({
        ...state,
        property: withoutPropertyLien(
          state.property ?? emptyPropertyRegistry(),
          p.propertyId,
          p.lienId,
        ),
      }));
    }
    // --- mortgages --------------------------------------------------------------------------------
    case 'MortgageIssued': {
      const p = payload as W3MortgageIssuedPayload;
      const next = update(projection, (state) => ({
        ...state,
        mortgages: withMortgageIssued(state.mortgages ?? emptyMortgageLedger(), p.terms, p.lienId),
      }));
      return applyW3PropertyTransfer(next, p.transaction, type);
    }
    case 'MortgageInstallmentPaid': {
      const p = payload as W3EventPayloadByType['MortgageInstallmentPaid'];
      const next = update(projection, (state) => ({
        ...state,
        mortgages: withMortgageInstallmentPaid(
          state.mortgages ?? emptyMortgageLedger(),
          p.installment,
        ),
      }));
      return applyW3PropertyTransfer(next, p.transaction, type);
    }
    case 'MortgageDefaulted': {
      const p = payload as W3EventPayloadByType['MortgageDefaulted'];
      return update(projection, (state) => ({
        ...state,
        mortgages: withMortgageDefaulted(
          state.mortgages ?? emptyMortgageLedger(),
          p.mortgageId,
          p.at,
        ),
      }));
    }
    case 'MortgageEnforced': {
      const p = payload as W3EventPayloadByType['MortgageEnforced'];
      return update(projection, (state) => ({
        ...state,
        mortgages: withMortgageEnforced(
          state.mortgages ?? emptyMortgageLedger(),
          p.mortgageId,
          p.auctionId,
          p.at,
        ),
      }));
    }
    default:
      return undefined;
  }
}

registerWorldEventApplier(applyW3PropertyEvent);
