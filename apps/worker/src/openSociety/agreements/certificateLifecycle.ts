import { openSeriesObligations, type AgreementEvent } from '@aivilization/agreements';
import {
  certificateEscrow,
  publicServiceBalance,
  parseEnterprisePartyId,
} from '@aivilization/world';
import type { OpenSocietyState, OpenSocietyManifest, OpenSocietyEffects } from '../types';
import { settleTransfers } from './settlement';

/** One settlement releases the unused deposit and cancels listings. A firm winding
 * up collects its pledged cash here, then allocates it against the secured claims. */
export function settleCertificates(input: {
  state: OpenSocietyState;
  manifest: OpenSocietyManifest;
  requestId: string;
  closing?: string;
}): OpenSocietyEffects {
  const { state, closing } = input;
  const book = state.agreements;
  const c = book?.certificates;
  if (!book || !c) return {};
  const at = state.world.clock.now;
  const events: AgreementEvent[] = [];
  const transfers: { from: string; to: string; amountCents: number; what: 'claim' }[] = [];
  const ended = new Set<string>();
  for (const s of Object.values(c.series)) {
    if (s.status === 'closed' || (closing !== undefined && s.issuerId !== closing)) continue;
    const firm = state.world.enterprises[parseEnterprisePartyId(s.issuerId) ?? ''];
    const gone = firm?.status === 'closed' || state.residents[s.issuerId]?.gone !== undefined;
    const expired =
      s.kind === 'policy' ? at >= s.coverUntil! : s.kind === 'bond' && at >= s.offerUntil;
    if (!closing && !expired && (!gone || s.kind === 'policy')) continue;
    const owed = openSeriesObligations(book, s.id);
    if (!closing && owed.length) continue;
    const from = certificateEscrow(s.id);
    const amountCents = publicServiceBalance(state.world, from);
    if (amountCents > 0)
      transfers.push({ from, to: gone ? 'public' : s.issuerId, amountCents, what: 'claim' });
    ended.add(s.id);
    events.push({
      type: 'CertificateChanged',
      change: 'closed',
      certificate: { ...s, closedAt: at, status: 'closed', lots: [] },
    });
  }
  for (const ask of Object.values(c.asks)) {
    if (ask.status !== 'open') continue;
    if (
      ended.has(ask.seriesId) ||
      ask.obligationIds.some((id) => {
        const o = book.obligations[id];
        return o?.status !== 'open' || o.creditorId !== ask.sellerId || o.dueAt <= at;
      })
    )
      events.push({
        type: 'CertificateAskChanged',
        change: 'withdrawn',
        ask: { ...ask, status: 'withdrawn' },
      });
  }
  const before = events.length ? { agreementEvents: events } : {};
  return transfers.length
    ? settleTransfers({ ...input, ref: 'certificates', reason: 'obligation', before, transfers })
    : before;
}
