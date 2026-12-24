/**
 * Who a resident's money came from, traced through intermediate accounts.
 *
 * Domains record money as double-entry accounting transactions. Many flows between residents do not
 * go account to account: an order's payment waits in an escrow (clearing) account, a collective
 * pays out of a pooled account, an enterprise pays wages out of what customers paid it. Labeling a
 * credit by the immediate payer would call all of those "not from residents", and labeling every
 * credit to a resident "from residents" would count escrow refunds of one's own money as income.
 *
 * So every account that can hold residents' money remembers whose money it holds. When it pays a
 * resident, their own money comes back first ("returned", not income); the rest is attributed to
 * the residents who funded it, and any remainder to the account's own sector. Public and external
 * sources (treasury, market maker, outside world, monetary authority) are origins, not traced.
 */
export type TracedTransaction = {
  readonly transactionId: string;
  readonly reason: string;
  readonly entries: readonly {
    readonly account: { readonly accountId: string; readonly sector: string };
    readonly amount: number;
  }[];
};

/** Every accounting transaction nested anywhere in an event payload. */
export function accountingTransactions(payload: unknown): TracedTransaction[] {
  const found: TracedTransaction[] = [];
  const walk = (value: unknown, depth: number) => {
    if (value === null || typeof value !== 'object' || depth > 12) return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
      return;
    }
    const v = value as Record<string, unknown>;
    if (typeof v.transactionId === 'string' && Array.isArray(v.entries)) {
      const entries = v.entries.flatMap((entry: unknown) => {
        const e = entry as {
          account?: { accountId?: unknown; sector?: unknown };
          amount?: unknown;
        };
        return typeof e?.account?.accountId === 'string' &&
          typeof e.account.sector === 'string' &&
          typeof e.amount === 'number' &&
          Number.isFinite(e.amount)
          ? [
              {
                account: { accountId: e.account.accountId, sector: e.account.sector },
                amount: e.amount,
              },
            ]
          : [];
      });
      found.push({
        transactionId: v.transactionId,
        reason: typeof v.reason === 'string' ? v.reason : 'unspecified',
        entries,
      });
      return;
    }
    for (const item of Object.values(v)) walk(item, depth + 1);
  };
  walk(payload, 0);
  return found;
}
