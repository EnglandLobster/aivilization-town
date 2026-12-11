/**
 * W3 block Ⅰ's world-event family: custody, judicial auctions, insolvency, claims, covenants, the
 * constitution, public debt, public spending and enterprise ledger entries.
 *
 * The applier folds each committed fact into the optional sidecar and moves exactly the money and
 * goods the fact names. Money moves only inside the fact's balanced transaction: domestic accounts
 * (residents, enterprises, the treasury and custody) leave the supply unchanged, and only the
 * external side of an outside subscription, a coupon to an outside holder or the upper level's
 * receivership advance changes it, by the transaction's own circulating delta. A replay applies
 * the same facts and never decides again. Every other event returns `undefined`.
 */
import { applyCustodyMovement, type CustodyLedger } from '@aivilization/authority';
import {
  applyClaimRegister,
  EMPTY_CLAIM_REGISTER,
  type ClaimRegister,
  type InsolvencyCase,
} from '@aivilization/credit';
import {
  applyConstitutionMeasure,
  applyConstitutionRefusal,
  applyMeasureBallot,
  applyPublicDebtHolding,
  applyPublicDebtIssue,
  applyPublicDebtPaymentIndex,
  applyPublicDebtStatus,
  setFiscalSuspension,
  EMPTY_PUBLIC_DEBT_LEDGER,
  type ConstitutionState,
} from '@aivilization/governance';
import { applyJournalEntry } from '@aivilization/enterprise';
import { calculateCirculatingMoneyDelta, type AccountingTransaction } from '@aivilization/economy';
import type { CharterGrant } from '@aivilization/authority';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';
import { charterProjectionOf } from './gApplier';
import { commercialBankBondDelta, commercialBankReservesDelta } from './handlers/banking';
import { settleFiscalTaxClaims } from './w4MetroApplier';
import {
  readW3InstitutionState,
  writeW3InstitutionState,
  type AuctionListedFact,
  type AuctionLot,
  type AuctionSoldFact,
  type ClaimAssignedFact,
  type ConstitutionAmendedFact,
  type ConstitutionRefusedFact,
  type CovenantBreachFact,
  type CovenantRegisteredFact,
  type CustodyMovedFact,
  type CustodyOpenedFact,
  type InsolvencyAcceptedFact,
  type InsolvencyClaimFact,
  type InsolvencyClosedFact,
  type InsolvencyDistributionFact,
  type InsolvencyFiledFact,
  type InsolvencyPlanFact,
  type InsolvencyVotedFact,
  type PublicDebtIssuedFact,
  type PublicDebtPaymentFact,
  type PublicDebtStatusFact,
  type PublicDebtSubscribedFact,
  type W3InstitutionState,
} from './w3InstitutionSidecar';
import type { PublicSpendingRecordedPayload, LedgerEntryCommittedPayload } from './w3Events';

const EPSILON = 1e-9;

export const W3_INSTITUTION_EVENT_TYPES: ReadonlySet<string> = new Set([
  'CustodyOpened',
  'CustodyDeposited',
  'CustodyWithdrawn',
  'JudicialAuctionListed',
  'JudicialAuctionLowered',
  'JudicialAuctionSold',
  'InsolvencyFiled',
  'InsolvencyAccepted',
  'InsolvencyClaimFiled',
  'InsolvencyPlanFiled',
  'InsolvencyVoted',
  'InsolvencyDistributionRecorded',
  'InsolvencyClosed',
  'ClaimAssigned',
  'CovenantRegistered',
  'CovenantBreachRecorded',
  'ConstitutionAmended',
  'ConstitutionAmendmentRefused',
  'PublicDebtIssued',
  'PublicDebtSubscribed',
  'PublicDebtPaymentMade',
  'PublicDebtDefaulted',
  'PublicDebtTighteningStarted',
  'PublicDebtReceivershipStarted',
  'PublicDebtRecovered',
  'PublicSpendingRecorded',
  'LedgerEntryCommitted',
]);

type Working = { projection: WorldProjection; state: W3InstitutionState };

function fail(eventType: string, detail: string): never {
  throw new Error(`w3-institution:${eventType}:${detail}`);
}

/** Credit or debit one account of a transaction (custody lives in the sidecar). */
function creditAccount(
  working: Working,
  accountId: string,
  sector: string,
  amount: number,
  type: string,
): void {
  const ownerId = accountId.slice(sector.length + 1);
  if (ownerId.length === 0) fail(type, 'account');
  const p = working.projection;
  switch (sector) {
    case 'agent': {
      const agent = p.agents[ownerId];
      if (agent === undefined) fail(type, `unknown-agent:${ownerId}`);
      if (agent.balance + amount < -EPSILON) fail(type, `agent-overdrawn:${ownerId}`);
      working.projection = {
        ...p,
        agents: { ...p.agents, [ownerId]: { ...agent, balance: agent.balance + amount } },
      };
      return;
    }
    case 'enterprise': {
      const enterprise = p.enterprises[ownerId];
      if (enterprise === undefined) fail(type, `unknown-enterprise:${ownerId}`);
      if (enterprise.balance + amount < -EPSILON) fail(type, `enterprise-overdrawn:${ownerId}`);
      working.projection = {
        ...p,
        enterprises: {
          ...p.enterprises,
          [ownerId]: { ...enterprise, balance: enterprise.balance + amount },
        },
      };
      return;
    }
    case 'treasury': {
      const treasury = (p.treasury ?? 0) + amount;
      if (treasury < -EPSILON) fail(type, 'treasury-overdrawn');
      working.projection = { ...p, treasury };
      return;
    }
    case 'estate': {
      if (!ownerId.startsWith('custody:')) fail(type, `not-a-custody-account:${ownerId}`);
      working.state = {
        ...working.state,
        custody: applyCustodyMovement(working.state.custody ?? {}, ownerId, amount),
      };
      return;
    }
    case 'external':
      return;
    case 'bank': {
      // W4.F: a commercial bank's vault holds and is paid municipal bonds (`bank:<bankId>`).
      working.projection = commercialBankReservesDelta(p, ownerId, amount, type);
      return;
    }
    default:
      fail(type, `sector:${sector}`);
  }
}

/** Apply a balanced transaction; only its external side changes the supply. */
function moveMoney(
  working: Working,
  transaction: AccountingTransaction | undefined,
  type: string,
): void {
  if (transaction === undefined) return;
  const delta = calculateCirculatingMoneyDelta(transaction);
  for (const entry of transaction.entries)
    creditAccount(working, entry.account.accountId, entry.account.sector, entry.amount, type);
  if (Math.abs(delta) > EPSILON)
    working.projection = {
      ...working.projection,
      moneySupply: working.projection.moneySupply + delta,
    };
}

function adjustInventory(
  working: Working,
  holderId: string,
  commodity: string,
  delta: number,
  type: string,
): void {
  const p = working.projection;
  const bump = (inventory: Readonly<Record<string, number>>) => {
    const next = (inventory[commodity] ?? 0) + delta;
    if (next < -EPSILON) fail(type, `inventory-short:${holderId}:${commodity}`);
    const copy = { ...inventory };
    if (Math.abs(next) < EPSILON) delete copy[commodity];
    else copy[commodity] = next;
    return copy;
  };
  const agent = p.agents[holderId];
  if (agent !== undefined) {
    working.projection = {
      ...p,
      agents: { ...p.agents, [holderId]: { ...agent, inventory: bump(agent.inventory) } },
    };
    return;
  }
  const enterprise = p.enterprises[holderId];
  if (enterprise === undefined) fail(type, `unknown-holder:${holderId}`);
  working.projection = {
    ...p,
    enterprises: {
      ...p.enterprises,
      [holderId]: { ...enterprise, inventory: bump(enterprise.inventory) },
    },
  };
}

function moveLot(working: Working, lot: AuctionLot, buyerId: string, type: string): void {
  adjustInventory(working, lot.holderId, lot.commodity, -lot.quantity, type);
  adjustInventory(working, buyerId, lot.commodity, lot.quantity, type);
}

function putCase(working: Working, entry: InsolvencyCase): void {
  working.state = {
    ...working.state,
    insolvency: { ...(working.state.insolvency ?? {}), [entry.record.caseId]: entry },
  };
}

function caseOf(working: Working, caseId: string, type: string): InsolvencyCase {
  const entry = working.state.insolvency?.[caseId];
  if (entry === undefined) fail(type, `unknown-case:${caseId}`);
  return entry;
}

function putCustody(working: Working, custody: CustodyLedger): void {
  working.state = { ...working.state, custody };
}

function constitutionOf(
  working: Working,
  type: string,
  opening?: ConstitutionState,
): ConstitutionState {
  const state = working.state.constitution ?? opening;
  if (state === undefined) fail(type, 'constitution-not-established');
  return state;
}

/** Restore committed W2a grants a reorganization plan brings back. */
function restoreCommittedGrants(working: Working, grantIds: readonly string[]): void {
  const charter = charterProjectionOf(working.projection);
  if (charter === undefined) return;
  const grants: Record<string, CharterGrant> = { ...charter.grants };
  let changed = false;
  for (const grantId of grantIds) {
    const grant = grants[grantId];
    if (grant !== undefined && grant.status === 'suspended') {
      grants[grantId] = { ...grant, status: 'active' };
      changed = true;
    }
  }
  if (changed)
    working.projection = {
      ...working.projection,
      w2aCharter: { ...charter, grants },
    } as WorldProjection;
}

export function applyW3InstitutionEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (!W3_INSTITUTION_EVENT_TYPES.has(event.type)) return undefined;
  const type = event.type;
  const payload = event.payload as unknown;
  const working: Working = { projection, state: readW3InstitutionState(projection) ?? {} };
  switch (type) {
    case 'CustodyOpened': {
      const p = payload as CustodyOpenedFact;
      const custody = working.state.custody ?? {};
      if (custody[p.account.custodyId] !== undefined) fail(type, 'duplicate-custody');
      putCustody(working, {
        ...custody,
        [p.account.custodyId]: { account: p.account, balance: 0, releaserIds: [...p.releaserIds] },
      });
      moveMoney(working, p.transaction, type);
      break;
    }
    case 'CustodyDeposited':
    case 'CustodyWithdrawn': {
      const p = payload as CustodyMovedFact;
      if (working.state.custody?.[p.custodyId] === undefined) fail(type, 'unknown-custody');
      moveMoney(working, p.transaction, type);
      if (p.covenantAward !== undefined) {
        const covenants = working.state.covenants ?? {};
        const record = covenants[p.covenantAward.covenantId];
        if (record === undefined) fail(type, 'unknown-covenant');
        const { covenantId: _id, ...award } = p.covenantAward;
        void _id;
        const awards =
          type === 'CustodyDeposited'
            ? [...record.awards, award]
            : record.awards.map((entry) =>
                entry.awardId === award.awardId ? { ...entry, enforcedAt: p.at } : entry,
              );
        working.state = {
          ...working.state,
          covenants: { ...covenants, [p.covenantAward.covenantId]: { ...record, awards } },
        };
      }
      if (p.closes === true) {
        const custody = working.state.custody!;
        putCustody(working, {
          ...custody,
          [p.custodyId]: { ...custody[p.custodyId]!, closedAt: p.at },
        });
      }
      break;
    }
    case 'JudicialAuctionListed':
    case 'JudicialAuctionLowered': {
      const p = payload as AuctionListedFact;
      const auctions = working.state.auctions ?? {};
      const current = auctions[p.terms.auctionId];
      if (type === 'JudicialAuctionListed' && current !== undefined)
        fail(type, 'duplicate-auction');
      if (type === 'JudicialAuctionLowered' && current === undefined) fail(type, 'unknown-auction');
      working.state = {
        ...working.state,
        auctions: {
          ...auctions,
          [p.terms.auctionId]: {
            terms: p.terms,
            reading: p.reading,
            ...((p.lot ?? current?.lot) === undefined ? {} : { lot: p.lot ?? current!.lot! }),
            ...((p.caseId ?? current?.caseId) === undefined
              ? {}
              : { caseId: p.caseId ?? current!.caseId! }),
          },
        },
      };
      if (p.caseId !== undefined && type === 'JudicialAuctionListed') {
        const entry = caseOf(working, p.caseId, type);
        putCase(working, {
          ...entry,
          auctionIds: [...entry.auctionIds, p.terms.auctionId],
          ...(p.startsLiquidation === undefined
            ? {}
            : {
                record: { ...entry.record, status: 'liquidating' },
                path: 'liquidation',
                ...(p.startsLiquidation.smallEstate ? { smallEstate: true } : {}),
              }),
        });
      }
      break;
    }
    case 'JudicialAuctionSold': {
      const p = payload as AuctionSoldFact;
      const auctions = working.state.auctions ?? {};
      const current = auctions[p.auctionId];
      if (current === undefined) fail(type, 'unknown-auction');
      if (current.reading.status === 'sold') fail(type, 'already-sold');
      if (p.reading.status === 'sold') {
        if (p.buyerId === undefined) fail(type, 'buyer');
        moveMoney(working, p.transaction, type);
        if (current.lot !== undefined) moveLot(working, current.lot, p.buyerId, type);
      }
      working.state = {
        ...working.state,
        auctions: {
          ...auctions,
          [p.auctionId]: {
            ...current,
            reading: p.reading,
            ...(p.buyerId === undefined ? {} : { buyerId: p.buyerId }),
          },
        },
      };
      break;
    }
    case 'InsolvencyFiled': {
      const p = payload as InsolvencyFiledFact;
      if (working.state.insolvency?.[p.caseId] !== undefined) fail(type, 'duplicate-case');
      putCase(working, p.caseState);
      break;
    }
    case 'InsolvencyAccepted': {
      const p = payload as InsolvencyAcceptedFact;
      caseOf(working, p.record.caseId, type);
      putCase(working, p.caseState);
      const suspensions = { ...(working.state.suspensions ?? {}) };
      for (const suspension of p.suspensions) suspensions[suspension.grantId] = suspension;
      working.state = { ...working.state, suspensions };
      break;
    }
    case 'InsolvencyClaimFiled': {
      const p = payload as InsolvencyClaimFact;
      const entry = caseOf(working, p.claim.caseId, type);
      if (p.change === 'filed' && entry.claims[p.claim.claimId] !== undefined)
        fail(type, 'duplicate-claim');
      if (p.change !== 'filed' && entry.claims[p.claim.claimId] === undefined)
        fail(type, 'unknown-claim');
      putCase(working, { ...entry, claims: { ...entry.claims, [p.claim.claimId]: p.claim } });
      break;
    }
    case 'InsolvencyPlanFiled': {
      const p = payload as InsolvencyPlanFact;
      const entry = caseOf(working, p.plan.caseId, type);
      putCase(working, { ...entry, plan: p.plan, votingClosesAt: p.votingClosesAt });
      break;
    }
    case 'InsolvencyVoted': {
      const p = payload as InsolvencyVotedFact;
      const entry = caseOf(working, p.caseId, type);
      if (p.ballot !== undefined)
        putCase(working, {
          ...entry,
          ballots: { ...entry.ballots, [p.ballot.creditorId]: p.ballot },
        });
      else if (p.final !== undefined)
        putCase(working, {
          ...entry,
          record: { ...entry.record, status: 'plan-voted' },
          tally: p.final.tally,
          path: p.final.path,
        });
      else fail(type, 'ballot-or-final');
      break;
    }
    case 'InsolvencyDistributionRecorded': {
      const p = payload as InsolvencyDistributionFact;
      const entry = caseOf(working, p.distribution.caseId, type);
      for (const transaction of p.transactions ?? []) moveMoney(working, transaction, type);
      // v2 (W4.F): `TaxClaimPort` claims the distribution paid are paid in the fiscal ledger.
      if ((p as { readonly priorityVersion?: string }).priorityVersion === 'v2')
        working.projection = settleFiscalTaxClaims(
          working.projection,
          p.distribution.lines,
          p.distribution.at,
        );
      putCase(working, {
        ...entry,
        record: { ...entry.record, status: 'distributing' },
        ...(p.distribution.lines.length === 0 ? {} : { distribution: p.distribution }),
      });
      break;
    }
    case 'InsolvencyClosed': {
      const p = payload as InsolvencyClosedFact;
      const entry = caseOf(working, p.caseId, type);
      const closedStatus = p.outcome === 'dismissed' ? 'dismissed' : 'closed';
      putCase(working, {
        ...entry,
        record: { ...entry.record, status: closedStatus, closedAt: p.at },
        outcome: p.outcome,
      });
      if (entry.custodyId !== undefined && working.state.custody?.[entry.custodyId] !== undefined) {
        const custody = working.state.custody;
        const record = custody[entry.custodyId]!;
        if (record.balance > EPSILON) fail(type, 'custody-not-empty');
        putCustody(working, { ...custody, [entry.custodyId]: { ...record, closedAt: p.at } });
      }
      if (p.outcome === 'reorganized') {
        if (entry.plan === undefined || entry.path !== 'reorganization')
          fail(type, 'restoration-requires-plan-fact');
        const suspensions = { ...(working.state.suspensions ?? {}) };
        for (const grantId of p.restoredGrantIds) {
          const suspension = suspensions[grantId];
          if (suspension === undefined) fail(type, `unknown-suspension:${grantId}`);
          suspensions[grantId] = { ...suspension, restoredAt: p.at };
        }
        working.state = { ...working.state, suspensions };
        restoreCommittedGrants(working, p.restoredGrantIds);
        let claims: ClaimRegister = working.state.claims ?? EMPTY_CLAIM_REGISTER;
        for (const registered of p.registeredClaims ?? [])
          claims = applyClaimRegister(claims, registered);
        working.state = { ...working.state, claims };
      }
      if (p.outcome === 'liquidated') {
        const debtor = working.projection.enterprises[entry.record.debtorId];
        if (debtor !== undefined)
          working.projection = {
            ...working.projection,
            enterprises: {
              ...working.projection.enterprises,
              [debtor.enterpriseId]: { ...debtor, status: 'closed', closedAt: p.at },
            },
          };
      }
      break;
    }
    case 'ClaimAssigned': {
      const p = payload as ClaimAssignedFact;
      moveMoney(working, p.transaction, type);
      working.state = {
        ...working.state,
        claims: applyClaimRegister(
          working.state.claims ?? EMPTY_CLAIM_REGISTER,
          p.entry,
          p.assignment,
        ),
      };
      break;
    }
    case 'CovenantRegistered': {
      const p = payload as CovenantRegisteredFact;
      const covenants = working.state.covenants ?? {};
      if (covenants[p.covenant.covenantId] !== undefined) fail(type, 'duplicate-covenant');
      moveMoney(working, p.transaction, type);
      working.state = {
        ...working.state,
        covenants: {
          ...covenants,
          [p.covenant.covenantId]: {
            covenant: p.covenant,
            adjudicatorId: p.adjudicatorId,
            damagesCap: p.damagesCap,
            consideration: p.consideration,
            breaches: [],
            awards: [],
          },
        },
      };
      break;
    }
    case 'CovenantBreachRecorded': {
      const p = payload as CovenantBreachFact;
      const covenants = working.state.covenants ?? {};
      const record = covenants[p.covenantId];
      if (record === undefined) fail(type, 'unknown-covenant');
      working.state = {
        ...working.state,
        covenants: {
          ...covenants,
          [p.covenantId]: { ...record, breaches: [...record.breaches, p.breach] },
        },
      };
      break;
    }
    case 'ConstitutionAmended': {
      const p = payload as ConstitutionAmendedFact;
      const state = constitutionOf(working, type, p.opening);
      const next =
        p.ballot !== undefined
          ? applyMeasureBallot(state, p.measure.measureId, p.ballot.voterId, p.ballot.approve)
          : applyConstitutionMeasure(state, p.measure);
      working.state = { ...working.state, constitution: next };
      break;
    }
    case 'ConstitutionAmendmentRefused': {
      const p = payload as ConstitutionRefusedFact;
      const state = constitutionOf(working, type, p.opening);
      working.state = {
        ...working.state,
        constitution: applyConstitutionRefusal(state, {
          measureId: p.amendmentId,
          ruleId: p.ruleId as never,
          reason: p.reason,
          stage: p.stage,
          at: p.at,
        }),
      };
      break;
    }
    case 'PublicDebtIssued': {
      const p = payload as PublicDebtIssuedFact;
      const ledger = working.state.publicDebt ?? EMPTY_PUBLIC_DEBT_LEDGER;
      if (ledger.issues[p.issuance.issuanceId] !== undefined) fail(type, 'duplicate-issuance');
      const constitution = constitutionOf(working, type);
      const measure = constitution.measures[p.resolutionId];
      if (measure === undefined || measure.phase !== 'passed' || measure.usedBy !== undefined)
        fail(type, 'resolution');
      working.state = {
        ...working.state,
        publicDebt: applyPublicDebtIssue(ledger, p.issue),
        constitution: applyConstitutionMeasure(constitution, {
          ...measure,
          usedBy: p.issuance.issuanceId,
        }),
      };
      break;
    }
    case 'PublicDebtSubscribed': {
      const p = payload as PublicDebtSubscribedFact;
      moveMoney(working, p.transaction, type);
      // A commercial bank's subscription is a bond position on its own book (BC2, W4.F).
      if (p.subscriberId.startsWith('bank:'))
        working.projection = commercialBankBondDelta(
          working.projection,
          p.subscriberId.slice('bank:'.length),
          p.holding.claimId,
          p.amount,
          type,
        );
      // A subscription creates (or enlarges) a transferable bond holding in the claim register.
      const register = working.state.claims ?? EMPTY_CLAIM_REGISTER;
      const existing = register.entries[p.holding.claimId];
      working.state = {
        ...working.state,
        publicDebt: applyPublicDebtHolding(
          working.state.publicDebt ?? EMPTY_PUBLIC_DEBT_LEDGER,
          p.issuanceId,
          p.holding,
        ),
        claims: applyClaimRegister(register, {
          claimId: p.holding.claimId,
          kind: 'bond',
          obligorId: 'treasury',
          originalCreditorId: p.holding.subscriberId,
          holderId: existing?.holderId ?? p.holding.subscriberId,
          face: p.holding.principal,
          transferRestricted: false,
          createdAt: existing?.createdAt ?? p.at,
        }),
      };
      break;
    }
    case 'PublicDebtPaymentMade': {
      const p = payload as PublicDebtPaymentFact;
      moveMoney(working, p.transaction, type);
      // Principal repaid to a commercial bank shrinks its bond position; the coupon is income.
      if (p.holderId.startsWith('bank:') && p.claimId !== undefined && p.principal > 0)
        working.projection = commercialBankBondDelta(
          working.projection,
          p.holderId.slice('bank:'.length),
          p.claimId,
          -p.principal,
          type,
        );
      const ledger = working.state.publicDebt ?? EMPTY_PUBLIC_DEBT_LEDGER;
      working.state = {
        ...working.state,
        publicDebt:
          p.receiverRepayment === true
            ? applyPublicDebtStatus(ledger, {
                status: ledger.status,
                at: p.at,
                advanceDelta: -(p.coupon + p.principal),
              })
            : applyPublicDebtPaymentIndex(ledger, p.issuanceId, p.index ?? 0),
      };
      break;
    }
    case 'PublicDebtDefaulted':
    case 'PublicDebtTighteningStarted':
    case 'PublicDebtReceivershipStarted':
    case 'PublicDebtRecovered': {
      const ledger = working.state.publicDebt ?? EMPTY_PUBLIC_DEBT_LEDGER;
      if (type === 'PublicDebtDefaulted') {
        const p = payload as { readonly issuanceId: string; readonly at: number };
        working.state = {
          ...working.state,
          publicDebt: applyPublicDebtStatus(ledger, {
            status: 'defaulted',
            at: p.at,
            issuanceId: p.issuanceId,
          }),
        };
        break;
      }
      const p = payload as PublicDebtStatusFact;
      if (type === 'PublicDebtTighteningStarted') break; // the default fact already tightened
      const receivership = type === 'PublicDebtReceivershipStarted';
      const constitution = working.state.constitution;
      working.state = {
        ...working.state,
        publicDebt: applyPublicDebtStatus(ledger, {
          status: receivership ? 'receivership' : 'recovered',
          at: p.at,
          ...(receivership ? { advanceDelta: p.advance ?? 0 } : {}),
        }),
        ...(constitution === undefined
          ? {}
          : { constitution: setFiscalSuspension(constitution, receivership) }),
      };
      break;
    }
    case 'PublicSpendingRecorded': {
      const p = payload as PublicSpendingRecordedPayload;
      moveMoney(working, p.transaction, type);
      const key = p.institutionId ?? p.service;
      const spent = working.state.spent ?? {};
      working.state = {
        ...working.state,
        spent: { ...spent, [key]: (spent[key] ?? 0) + p.amount },
      };
      break;
    }
    case 'LedgerEntryCommitted': {
      const p = payload as LedgerEntryCommittedPayload;
      const ledgers = working.state.ledgers ?? {};
      const ledger = ledgers[p.entry.enterpriseId] ?? {
        enterpriseId: p.entry.enterpriseId,
        entries: [],
      };
      if (ledger.entries.some((entry) => entry.entryId === p.entry.entryId))
        fail(type, 'duplicate-entry');
      working.state = {
        ...working.state,
        ledgers: { ...ledgers, [p.entry.enterpriseId]: applyJournalEntry(ledger, p.entry) },
      };
      break;
    }
    default:
      return undefined;
  }
  return writeW3InstitutionState(working.projection, working.state);
}

registerWorldEventApplier(applyW3InstitutionEvent);
