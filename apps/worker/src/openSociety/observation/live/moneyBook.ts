/**
 * Who has what money with whom at a commit, read from the books for the page: what a party owes and
 * is owed, its shares, bonds and policies, and what falls due. Facts side by side, no verdict.
 */
import type { Obligation } from '@aivilization/agreements';
import {
  dueInstallment,
  isUnresolvedDefault,
  outstandingLoanDebt,
  type LoanState,
} from '@aivilization/credit';
import {
  managingPartnersOf,
  percentOf,
  sharesOf,
  unpaidEarnedCents,
} from '@aivilization/enterprise';
import type { FirmBook, MoneyBook, MoneyTie } from '@aivilization/observability';
import { enterprisePartyId, parseEnterprisePartyId, TOWN_PARTY } from '@aivilization/world';
import type { OpenSocietyManifest, OpenSocietyState } from '../../types';
import { timeText, yuanText } from '../../units/humanUnits';
import { namesFor, plainWords } from './names';

export const DUE_SOON_DAYS = 7;
/** What a debt is for, where no agreement says it. */
const FOR: Partial<Record<Obligation['source']['kind'], string>> = {
  lease: '地租',
  utility: '水电费',
  support: '抚养费',
  wage: '工钱',
  case: '官司判的',
};
const COVER: Readonly<Record<string, string>> = {
  fire: '着火',
  injury: '受伤',
  illness: '生病',
  goods: '货物损失',
};

export function moneyBooks(state: OpenSocietyState, manifest: OpenSocietyManifest, dayMs: number) {
  const { world, agreements } = state;
  const { now } = world.clock;
  const name = namesFor(state, manifest);
  const time = (at: number) => timeText(at, dayMs);
  const daily = (loan: LoanState) => dueInstallment(loan, { accrualCadenceMs: dayMs }, now).due;
  const series = Object.values(agreements?.certificates?.series ?? {});
  /** The person or firm to go to from a line. */
  const who = (party: string): Pick<MoneyTie, 'person' | 'firm'> => {
    const firm = parseEnterprisePartyId(party);
    if (firm !== undefined) return { firm };
    return name.isPerson(party) ? { person: party } : {};
  };
  const live = Object.values(agreements?.obligations ?? {}).filter(
    ({ status }) => status === 'open' || status === 'defaulted',
  );

  const loanTie = (loan: LoanState): MoneyTie => {
    const late = loan.missedPayments > 0 || isUnresolvedDefault(loan);
    const until = loan.issuedAt + loan.termDays * dayMs;
    return {
      kind: 'bank',
      text: `欠镇银行 ${yuanText(Math.ceil(outstandingLoanDebt(loan)))}${loan.status === 'defaulted' ? '，已经违约' : `，每天扣约 ${yuanText(Math.round(daily(loan)))}，扣到第 ${Math.floor(until / dayMs) + 1} 天`}${loan.missedPayments > 0 ? `，有 ${loan.missedPayments} 天没扣够` : ''}`,
      cents: Math.ceil(outstandingLoanDebt(loan)),
      ...(late ? { late } : {}),
    };
  };
  const weekOf = (loan: LoanState): number =>
    loan.status !== 'active'
      ? Math.ceil(outstandingLoanDebt(loan))
      : Math.min(Math.ceil(outstandingLoanDebt(loan)), Math.round(daily(loan) * DUE_SOON_DAYS));

  const debt = (one: Obligation, owes: boolean): MoneyTie | undefined => {
    const other = owes ? one.creditorId : one.debtorId;
    const { content, dueAt: due, priceCents } = one;
    const paper =
      one.source.kind === 'certificate'
        ? agreements?.certificates?.series[one.source.id]?.kind
        : undefined;
    const reason =
      content.kind === 'money' && content.deposit === true
        ? '押金'
        : paper === 'policy'
          ? '保单的赔款'
          : paper === 'bond'
            ? owes
              ? '债券到期'
              : '买的债券到期'
            : FOR[one.source.kind];
    const why = reason === undefined ? '' : `（${reason}）`;
    const late = one.status === 'defaulted' || due <= now;
    const when = late ? `，说好 ${time(due)}，已经过了` : `，${time(due)} 前`;
    const base = { due, ...(late ? { late: true as const } : {}), ...who(other) };
    if (content.kind === 'wages') return undefined;
    if (content.kind === 'money')
      return {
        ...base,
        kind: paper === 'policy' ? 'policy' : paper === 'bond' ? 'bond' : owes ? 'owes' : 'owed',
        text: owes
          ? `${content.deposit ? '要退给' : '该给'}${name(other)} ${yuanText(content.amountCents)}${why}${when}`
          : `${name(other)}该${content.deposit ? '退' : '给'}的 ${yuanText(content.amountCents)}${why}${when}`,
        cents: content.amountCents,
      };
    const what =
      content.kind === 'goods'
        ? `${plainWords(content.commodity)} ×${Number(content.quantity.toFixed(2))}`
        : `「${plainWords(content.text)}」`;
    const paid = priceCents === undefined ? '' : `，货到收 ${yuanText(priceCents)}`;
    return {
      ...base,
      kind: owes ? 'owes' : 'owed',
      text: owes
        ? `该给${name(other)}${content.kind === 'goods' ? '交' : '办'} ${what}${paid}${when}`
        : `${name(other)}该${content.kind === 'goods' ? '交来' : '办'} ${what}${priceCents === undefined ? '' : `，到了付 ${yuanText(priceCents)}`}${when}`,
    };
  };

  /**
   * Units due together as one sum; of the times one agreement asks for the same, the next, and how
   * many more there are.
   */
  const debtsOf = (of: readonly Obligation[], owes: boolean): readonly MoneyTie[] => {
    const next = new Map<string, { one: Obligation; more: number }>();
    for (const one of [...of].sort((a, b) => a.dueAt - b.dueAt)) {
      const { content, debtorId, creditorId, source, dueAt, status } = one;
      const late = status === 'defaulted' || dueAt <= now;
      const key = [source.id, content.kind, debtorId, creditorId, late ? dueAt : ''].join(' ');
      const first = next.get(key);
      if (first === undefined) next.set(key, { one, more: 0 });
      else if (
        first.one.dueAt === dueAt &&
        first.one.content.kind === 'money' &&
        content.kind === 'money'
      )
        first.one = {
          ...first.one,
          content: {
            ...first.one.content,
            amountCents: first.one.content.amountCents + content.amountCents,
          },
        };
      else first.more += 1;
    }
    return [...next.values()].flatMap(({ one, more }) => {
      const tie = debt(one, owes);
      if (tie === undefined) return [];
      return [more === 0 ? tie : { ...tie, text: `${tie.text}，以后还有 ${more} 次` }];
    });
  };

  function book(party: string): MoneyBook {
    const firmId = parseEnterprisePartyId(party);
    const firm = firmId === undefined ? undefined : world.enterprises[firmId];
    const loans = Object.values(world.bank?.loans ?? {}).filter(
      (loan) => loan.status === 'active' || isUnresolvedDefault(loan),
    );
    const own = loans.filter((loan) => loan.borrowerAgentId === party);
    const debts = live.filter((one) => one.debtorId === party);
    const wages = Object.values(firm?.earnedPayroll?.claims ?? {});
    const wagesDue = new Map<string, number>();
    for (const claim of wages) {
      const cents = unpaidEarnedCents(claim);
      if (cents >= 1) wagesDue.set(claim.actorId, (wagesDue.get(claim.actorId) ?? 0) + cents);
    }
    const arrears =
      (firm?.sectorTaxArrearsCents ?? 0) +
      (firmId === undefined ? 0 : (world.socialInsurance?.firmArrearsCents[firmId] ?? 0));
    const ties: MoneyTie[] = [
      ...own.map(loanTie),
      ...[...wagesDue].map(
        ([id, cents]): MoneyTie => ({
          kind: 'owes',
          text: `该给${name(id)}的工钱 ${yuanText(Math.round(cents))}`,
          cents,
          person: id,
        }),
      ),
      ...(arrears > 0
        ? [
            {
              kind: 'owes',
              text: `欠镇上税费 ${yuanText(arrears)}`,
              cents: arrears,
              late: true,
            } as const,
          ]
        : []),
      ...debtsOf(debts, true),
      ...debtsOf(
        live.filter((one) => one.creditorId === party),
        false,
      ),
      ...(firm !== undefined ? [] : Object.values(world.enterprises)).flatMap((one): MoneyTie[] => {
        const cents = Object.values(one.earnedPayroll?.claims ?? {})
          .filter(({ actorId }) => actorId === party)
          .reduce((sum, claim) => sum + unpaidEarnedCents(claim), 0);
        const held = sharesOf(one);
        const mine = held.find(({ id }) => id === party);
        const runs = managingPartnersOf(one).includes(party);
        return [
          ...(cents < 1
            ? []
            : [
                {
                  kind: 'owed',
                  text: `${name(one.enterpriseId)}还没付的工钱 ${yuanText(Math.round(cents))}`,
                  cents,
                  firm: one.enterpriseId,
                } as const,
              ]),
          ...(mine === undefined || held.length < 2 || one.status === 'closed'
            ? []
            : [
                {
                  kind: 'share',
                  text: `${name(one.enterpriseId)}有 ${percentOf(mine.share)}% 是自己的${runs ? '，一起管店' : '，只出钱不管店'}`,
                  firm: one.enterpriseId,
                } as const,
              ]),
        ];
      }),
      ...series.flatMap((one): MoneyTie[] => {
        const units = one.lots
          .filter(({ holderId }) => holderId === party)
          .reduce((sum, lot) => sum + lot.units, 0);
        if (one.kind !== 'policy' || one.status !== 'open') return [];
        const cover = `${COVER[one.coverFor ?? ''] ?? '出事'}一回每份赔 ${yuanText(one.payoutCents ?? 0)}${one.coverUntil === undefined ? '' : `，保到${time(one.coverUntil)}`}`;
        return [
          ...(units === 0
            ? []
            : [
                {
                  kind: 'policy',
                  text: `买了${name(one.issuerId)}的保单 ${units} 份：${cover}`,
                  ...who(one.issuerId),
                } as const,
              ]),
          ...(one.issuerId !== party || one.unitsSold === 0
            ? []
            : [{ kind: 'policy', text: `卖出保单 ${one.unitsSold} 份：${cover}` } as const]),
        ];
      }),
      ...loans
        .filter((loan) => loan.guarantorId === party)
        .map(
          (loan): MoneyTie => ({
            kind: 'surety',
            text: `给${name(loan.borrowerAgentId)}的银行借款担保，还欠 ${yuanText(Math.ceil(outstandingLoanDebt(loan)))}`,
            ...who(loan.borrowerAgentId),
          }),
        ),
    ];
    const horizon = now + DUE_SOON_DAYS * dayMs;
    const deposit = world.bank?.deposits[party] ?? 0;
    return {
      cash: Math.floor(firm?.balance ?? world.agents[party]?.balance ?? 0),
      ...(deposit > 0 ? { deposit: Math.floor(deposit) } : {}),
      ties,
      dueSoon: Math.round(
        own.reduce((sum, loan) => sum + weekOf(loan), 0) +
          [...wagesDue.values()].reduce((sum, cents) => sum + cents, 0) +
          arrears +
          debts.reduce(
            (sum, { content, dueAt }) =>
              content.kind === 'money' && dueAt <= horizon ? sum + content.amountCents : sum,
            0,
          ),
      ),
    };
  }

  function firmBook(firmId: string): FirmBook | undefined {
    const firm = world.enterprises[firmId];
    if (firm === undefined) return undefined;
    return {
      ...book(enterprisePartyId(firmId)),
      firm: firmId,
      name: plainWords(firm.name),
      owner: firm.ownerAgentId,
      holders: (firm.ownership === 'state-owned' ? [] : sharesOf(firm)).map(({ id, share }) => ({
        id,
        percent: percentOf(share),
        runs: managingPartnersOf(firm).includes(id),
      })),
    };
  }

  /** What is to come for somebody and the firms they run, by its day, late ones first. */
  function ahead(id: string): { readonly at: number; readonly text: string }[] {
    const runs = Object.values(world.enterprises).filter(
      ({ ownerAgentId, status }) => ownerAgentId === id && status === 'active',
    );
    const parties = [id, ...runs.map(({ enterpriseId }) => enterprisePartyId(enterpriseId))];
    const dues = parties.flatMap((party) =>
      [true, false].flatMap((owes) =>
        debtsOf(
          live.filter(
            (one) =>
              (owes ? one.debtorId : one.creditorId) === party &&
              !parties.includes(owes ? one.creditorId : one.debtorId),
          ),
          owes,
        ).map((tie) => ({
          at: tie.due!,
          text: `${party === id ? '' : `${name(party)}的账：`}${tie.text.replace(`，${time(tie.due!)} 前`, '').replace('，已经过了', '')}`,
        })),
      ),
    );
    const asked = Object.values(agreements?.agreements ?? {})
      .filter(
        (one) =>
          one.status === 'open' &&
          one.counterpartyIds.some((p) => parties.includes(p)) &&
          one.proposerId !== TOWN_PARTY,
      )
      .map((one) => ({
        at: one.expiresAt,
        text: `${name(one.proposerId)}提的约定还等着答复，${time(one.expiresAt)} 作罢`,
      }));
    const reminders = Object.values(state.reminders)
      .filter(({ ownerId, done }) => ownerId === id && !done)
      .map(({ at, text }) => ({ at, text: `自己记的：${text}` }));
    return [...dues, ...asked, ...reminders].sort((a, b) => a.at - b.at);
  }

  /** What is left of a bank loan that still runs. */
  const leftOfLoan = (id: string): string | undefined => {
    const loan = world.bank?.loans[id];
    return loan?.status === 'active'
      ? `还欠银行 ${yuanText(Math.ceil(outstandingLoanDebt(loan)))}`
      : undefined;
  };

  return { book, firmBook, ahead, leftOfLoan, name };
}
