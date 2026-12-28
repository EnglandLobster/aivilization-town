import {
  EMPTY_CERTIFICATES_STATE,
  type AgreementEvent,
  type AgreementsState,
  type Stay,
} from './model';

const withOpen = (list: readonly string[], id: string, open: boolean): readonly string[] => {
  const has = list.includes(id);
  if (open === has) return list;
  return open ? [...list, id] : list.filter((entry) => entry !== id);
};

/**
 * Folds one event. Each event carries the record after its change, so replay needs nothing but the
 * events: the same log folds to the same state, byte for byte.
 */
export function applyAgreementEvent(
  state: AgreementsState,
  event: AgreementEvent,
): AgreementsState {
  switch (event.type) {
    case 'CertificateChanged': {
      const base = state.certificates ?? EMPTY_CERTIFICATES_STATE;
      const c = event.certificate;
      return {
        ...state,
        certificates: { ...base, series: { ...base.series, [c.id]: c } },
      };
    }
    case 'CertificateAskChanged': {
      const base = state.certificates ?? EMPTY_CERTIFICATES_STATE;
      const ask = event.ask;
      return {
        ...state,
        certificates: { ...base, asks: { ...base.asks, [ask.id]: ask } },
      };
    }
    case 'CertificateClaimRecorded': {
      const base = state.certificates ?? EMPTY_CERTIFICATES_STATE;
      const c = event.certificate;
      return {
        ...state,
        certificates: {
          ...base,
          series: { ...base.series, [c.id]: c },
          lossPaidCents: { ...base.lossPaidCents, [event.lossId]: event.totalForLossCents },
        },
      };
    }
    case 'AgreementChanged': {
      const a = event.agreement;
      return {
        ...state,
        agreements: { ...state.agreements, [a.id]: a },
        openAgreements: withOpen(state.openAgreements, a.id, a.status === 'open'),
      };
    }
    case 'ObligationChanged': {
      const o = event.obligation;
      return {
        ...state,
        obligations: { ...state.obligations, [o.id]: o },
        // A defaulted obligation is still owed: it stays open until met, forgiven or discharged.
        openObligations: withOpen(
          state.openObligations,
          o.id,
          o.status === 'open' || o.status === 'defaulted',
        ),
      };
    }
    case 'SecurityChanged': {
      const r = event.security;
      return {
        ...state,
        securities: { ...(state.securities ?? {}), [r.id]: r },
        openSecurities: withOpen(state.openSecurities ?? [], r.id, r.status === 'active'),
      };
    }
    case 'CaseChanged': {
      const c = event.case;
      return {
        ...state,
        cases: { ...state.cases, [c.id]: c },
        openCases: withOpen(state.openCases, c.id, c.status === 'open'),
      };
    }
  }
}

export function applyAgreementEvents(
  state: AgreementsState,
  events: readonly AgreementEvent[],
): AgreementsState {
  return events.reduce(applyAgreementEvent, state);
}

/**
 * A resident left a place they had been at: kept with every unfinished deed they owe there, so that
 * both parties, and a judge, can read whether and when they came.
 */
export function withStay(
  state: AgreementsState,
  residentId: string,
  placeId: string,
  stay: Stay,
): AgreementsState {
  let attendance = state.attendance;
  for (const id of state.openObligations) {
    const o = state.obligations[id]!;
    if (o.content.kind !== 'deed' || o.content.placeId !== placeId) continue;
    if (o.debtorId !== residentId || stay.to <= o.createdAt) continue;
    const from = Math.max(stay.from, o.createdAt);
    attendance = { ...attendance, [id]: [...(attendance?.[id] ?? []), { from, to: stay.to }] };
  }
  return attendance === state.attendance ? state : { ...state, attendance: attendance! };
}
