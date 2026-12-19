// Independent necessary-field enumerator for the memory architecture acceptance audit.
//
// This module deliberately imports no production code. It replays raw committed journal
// records (the same records stored in journal.jsonl / journal-segments) into a small
// read model that contains only facts needed to answer "what should be in front of the
// resident for this wake?" (memory-arch-final.md §4, "必要").
//
// Fixture inputs may add hand-annotated items. Those annotations live beside raw source
// references in the fixture JSON and are merged here with the same item shape.

export const SIM_DAY_MS = 86_400_000;

const EMPLOYABLE_LEG_KINDS = new Set(['employ', 'pay-every']);

const OFFICE_TITLES = {
  mayor: ['镇长'],
  judge: ['法官'],
  sheriff: ['治安官'],
  clerk: ['文书'],
  doctor: ['医生'],
};

export function createReplayState({ names = {}, initialState = {} } = {}) {
  const state = {
    names: new Map(Object.entries(names)),
    enterpriseNames: new Map(Object.entries(initialState.enterpriseNames ?? {})),
    messages: new Map(),
    agreements: new Map(),
    agreementHistory: new Map(),
    obligations: new Map(),
    obligationHistory: new Map(),
    cases: new Map(),
    caseHistory: new Map(),
    reminders: new Map(),
    body: new Map(),
    illness: new Map(),
    offices: new Map(),
    employments: new Map(), // agentId -> Map(key -> employment)
    publicJobs: new Map(), // agentId -> Set(occupationName)
    lastSequence: 0,
    lastAt: 0,
  };

  for (const [agentId, employments] of Object.entries(initialState.employments ?? {})) {
    const map = new Map();
    for (const employment of employments) {
      const key = employmentKey(employment);
      map.set(key, { ...employment });
    }
    state.employments.set(agentId, map);
  }
  for (const [officeId, residentId] of Object.entries(initialState.offices ?? {})) {
    if (residentId) state.offices.set(officeId, residentId);
  }
  for (const [agentId, body] of Object.entries(initialState.body ?? {})) {
    state.body.set(agentId, { ...body });
  }
  for (const [agentId, ill] of Object.entries(initialState.illness ?? {})) {
    state.illness.set(agentId, Boolean(ill));
  }

  return state;
}

function employmentKey(employment) {
  return employment.enterpriseId
    ? `enterprise:${employment.enterpriseId}`
    : `public:${employment.occupationName ?? 'job'}`;
}

function addEmployment(state, agentId, employment) {
  let map = state.employments.get(agentId);
  if (!map) {
    map = new Map();
    state.employments.set(agentId, map);
  }
  map.set(employmentKey(employment), {
    ...employment,
    startedAt: employment.startedAt ?? state.lastAt,
  });
}

function removeEnterpriseEmployment(state, agentId, enterpriseId) {
  const map = state.employments.get(agentId);
  if (!map) return;
  if (enterpriseId) {
    map.delete(`enterprise:${enterpriseId}`);
    for (const [key, value] of map) {
      if (value.enterpriseId === enterpriseId) map.delete(key);
    }
  }
}

function addHistory(historyMap, id, entry) {
  let list = historyMap.get(id);
  if (!list) {
    list = [];
    historyMap.set(id, list);
  }
  list.push(entry);
}

export function applyCommittedRecord(state, record) {
  if (!record || typeof record !== 'object') return;
  const sequence = numberOr(record.sequence, state.lastSequence);
  const at = numberOr(record.at, state.lastAt);
  state.lastSequence = Math.max(state.lastSequence, sequence);
  state.lastAt = Math.max(state.lastAt, at);

  // Direct reminder tool receipt. Reminders are committed by the schedule tool, not by
  // worldEvents; only successful receipts describe an actual reminder.
  if (record.capability === 'schedule.remind') {
    const result = record.result;
    const data = result && result.ok ? result.data : undefined;
    if (data && typeof data === 'object') {
      const id = data.id ?? data.filled?.id;
      if (id) {
        state.reminders.set(id, {
          id,
          ownerId: data.ownerId ?? record.actorId,
          at: numberOr(data.at, at),
          text: String(data.text ?? ''),
          done: Boolean(data.done),
          sequence,
          committedAt: at,
          filled: data.filled,
        });
      }
    }
  }

  for (const event of record.agreementEvents ?? []) {
    if (event?.type === 'AgreementChanged' && event.agreement) {
      const agreement = event.agreement;
      const previous = state.agreements.get(agreement.id);
      const change = String(event.change ?? agreement.status ?? 'changed');
      state.agreements.set(agreement.id, { ...agreement, _lastSequence: sequence, _lastAt: at });
      addHistory(state.agreementHistory, agreement.id, {
        sequence,
        at,
        change,
        status: agreement.status,
        agreement,
      });
      if (
        agreement.status === 'accepted' &&
        (change === 'accepted' || !previous || previous.status !== 'accepted')
      ) {
        for (const leg of agreement.legs ?? []) {
          if (leg.kind === 'employ' && leg.to && leg.from) {
            const employer = state.names.get(leg.from) ?? leg.from;
            const dailyCents = leg.dailyCents;
            const workplaceName =
              leg.enterpriseId && leg.enterpriseName
                ? leg.enterpriseName
                : leg.enterpriseId
                  ? (lookupEnterpriseName(state, leg.enterpriseId) ?? leg.enterpriseId)
                  : employer;
            addEmployment(state, leg.to, {
              kind: 'enterprise',
              enterpriseId: leg.enterpriseId ?? null,
              workplaceName,
              occupationName: leg.occupation ?? '雇员',
              dailyCents: typeof dailyCents === 'number' ? dailyCents : null,
              employerId: leg.from,
              agreementId: agreement.id,
              until: leg.until ?? null,
              startedAt: at,
            });
          }
        }
      }
    } else if (event?.type === 'ObligationChanged' && event.obligation) {
      const obligation = event.obligation;
      const change = String(event.change ?? obligation.status ?? 'changed');
      const previousHistory = state.obligationHistory.get(obligation.id) ?? [];
      const everDefaulted =
        previousHistory.some(
          (entry) => entry.change === 'defaulted' || entry.status === 'defaulted',
        ) ||
        change === 'defaulted' ||
        obligation.status === 'defaulted' ||
        (obligation.defaultedAt != null && obligation.defaultedAt <= at);
      state.obligations.set(obligation.id, {
        ...obligation,
        _lastSequence: sequence,
        _lastAt: at,
        _everDefaulted: everDefaulted,
        _lastChange: change,
      });
      addHistory(state.obligationHistory, obligation.id, {
        sequence,
        at,
        change,
        status: obligation.status,
        obligation,
      });
    } else if (event?.type === 'CaseChanged' && event.case) {
      const kase = event.case;
      const change = String(event.change ?? kase.status ?? 'changed');
      state.cases.set(kase.id, {
        ...kase,
        _lastSequence: sequence,
        _lastAt: at,
        _lastChange: change,
      });
      addHistory(state.caseHistory, kase.id, {
        sequence,
        at,
        change,
        status: kase.status,
        case: kase,
      });
    }
  }

  for (const event of record.informationEvents ?? []) {
    if (event?.type === 'MessageSent' && event.message?.id) {
      state.messages.set(event.message.id, { ...event.message, _sequence: sequence });
    }
  }

  for (const event of record.worldEvents ?? []) {
    const type = event?.type;
    const payload = event?.payload ?? {};
    if (type === 'PhysiologyChanged' && payload.agentId && payload.next) {
      state.body.set(payload.agentId, {
        health: numberOr(payload.next.health, undefined),
        satiety: numberOr(payload.next.satiety, undefined),
        energy: numberOr(payload.next.energy, undefined),
        at,
        sequence,
      });
    } else if (type === 'ResidentIllnessChanged' && payload.agentId) {
      const status = payload.status ?? payload.illness?.status;
      if (status === 'started') state.illness.set(payload.agentId, true);
      else if (status === 'ended') state.illness.set(payload.agentId, false);
    } else if (type === 'EnterpriseEmployeeLeft' || type === 'EnterpriseEmployeeLaidOff') {
      if (payload.agentId)
        removeEnterpriseEmployment(state, payload.agentId, payload.enterpriseId ?? null);
    } else if (type === 'EnterpriseEmployeeJoined') {
      if (payload.agentId) {
        const enterpriseId = payload.enterpriseId ?? null;
        addEmployment(state, payload.agentId, {
          kind: 'enterprise',
          enterpriseId,
          workplaceName:
            payload.enterpriseName ??
            (enterpriseId ? lookupEnterpriseName(state, enterpriseId) : null) ??
            enterpriseId,
          occupationName: payload.occupationName ?? '雇员',
          dailyCents: payload.dailyCents ?? payload.wageCents ?? null,
          employerId: payload.employerId ?? payload.ownerAgentId ?? null,
          agreementId: payload.agreementId ?? null,
          until: payload.until ?? null,
          startedAt: at,
        });
      }
    } else if (type === 'JobAssigned' && payload.agentId) {
      const existing = state.employments.get(payload.agentId);
      if (existing) {
        for (const [key, employment] of existing) {
          if (
            employment.kind === 'public' &&
            employment.occupationName === payload.occupationName
          ) {
            existing.delete(key);
          }
          if (
            payload.previousJob &&
            employment.kind !== 'enterprise' &&
            employment.occupationName === payload.previousJob
          ) {
            existing.delete(key);
          }
        }
      }
      addEmployment(state, payload.agentId, {
        kind: 'public',
        enterpriseId: null,
        workplaceName: payload.workplaceName ?? '镇上公岗',
        occupationName: payload.occupationName ?? '公岗',
        dailyCents: payload.dailyCents ?? null,
        employerId: 'town',
        agreementId: null,
        until: null,
        startedAt: at,
      });
    } else if (type === 'PublicJobLeft' && payload.agentId) {
      const map = state.employments.get(payload.agentId);
      if (map) {
        for (const [key, employment] of map) {
          if (
            employment.kind === 'public' &&
            (!payload.occupationName || employment.occupationName === payload.occupationName)
          ) {
            map.delete(key);
          }
        }
      }
    } else if (type === 'PublicOfficeAppointed' && payload.officeId) {
      if (payload.change === 'vacated' || payload.residentId == null)
        state.offices.delete(payload.officeId);
      else state.offices.set(payload.officeId, payload.residentId);
    } else if (type === 'PublicOfficesSettled') {
      const settlement = payload.settlement ?? {};
      for (const vacated of settlement.vacated ?? []) {
        const officeId = vacated.officeId ?? vacated.office;
        if (officeId && state.offices.get(officeId) === (vacated.residentId ?? vacated.resident)) {
          state.offices.delete(officeId);
        }
      }
      for (const seated of settlement.seated ?? []) {
        const officeId = seated.officeId ?? seated.office;
        const residentId = seated.residentId ?? seated.resident;
        if (officeId && residentId) state.offices.set(officeId, residentId);
      }
    }
  }
}

function lookupEnterpriseName(state, enterpriseId) {
  return state.enterpriseNames?.get(enterpriseId);
}

function numberOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function displayName(state, residentId) {
  if (!residentId) return '';
  if (residentId === 'town') return '镇上';
  if (residentId === 'system') return '系统';
  return state.names.get(residentId) ?? residentId;
}

function residentNameTokens(state, residentId) {
  if (!residentId) return [];
  const name = state.names.get(residentId);
  const tokens = [residentId];
  if (name) tokens.push(name);
  return tokens;
}

function makeItem({
  id,
  kind,
  categories,
  sections,
  text,
  evidence = {},
  match = {},
  partyIds = [],
  source = {},
}) {
  return {
    id,
    kind,
    categories: categories ?? [kind],
    sections: sections ?? [],
    text,
    evidence,
    match,
    partyIds,
    source,
  };
}

function agreementLegsActive(agreement, now) {
  const legs = agreement.legs ?? [];
  if (legs.some((leg) => leg.kind === 'employ' && (leg.until == null || leg.until > now)))
    return true;
  if (legs.some((leg) => leg.kind === 'pay-every' && (leg.until == null || leg.until > now)))
    return true;
  return false;
}

function agreementCounterparty(agreement, actorId) {
  if (agreement.proposerId === actorId) return agreement.counterpartyId;
  if (agreement.counterpartyId === actorId) return agreement.proposerId;
  return undefined;
}

function agreementInvolves(agreement, actorId) {
  if (agreement.proposerId === actorId || agreement.counterpartyId === actorId) return true;
  return (agreement.legs ?? []).some((leg) => leg.from === actorId || leg.to === actorId);
}

function agreementSummaryText(agreement, state) {
  const otherId = agreementCounterparty(agreement, agreement.proposerId);
  const text = String(agreement.text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const legs = (agreement.legs ?? [])
    .map((leg) => `${leg.kind}:${displayName(state, leg.from)}->${displayName(state, leg.to)}`)
    .join(', ');
  return `${agreement.id} ${agreement.status} ${displayName(state, agreement.proposerId)} -> ${displayName(state, otherId)} ${text} [${legs}]`;
}

function obligationInvolves(obligation, actorId) {
  if (obligation.debtorId === actorId || obligation.creditorId === actorId) return true;
  return false;
}

function obligationAmountYuan(obligation) {
  const content = obligation.content ?? {};
  if (typeof content.amountCents === 'number') return content.amountCents / 100;
  if (typeof obligation.amountCents === 'number') return obligation.amountCents / 100;
  if (typeof content.amount === 'number') return content.amount;
  return undefined;
}

function obligationOtherParty(obligation, actorId) {
  return obligation.debtorId === actorId ? obligation.creditorId : obligation.debtorId;
}

function formatYuanTokens(amount) {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return [];
  const fixed = Number.isInteger(amount)
    ? String(amount)
    : amount.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  const withComma = amount.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const tokens = [fixed];
  if (withComma !== fixed) tokens.push(withComma);
  return tokens;
}

function recentEnough(at, now, previousWakeAt) {
  if (typeof at !== 'number') return false;
  if (at > now) return false;
  if (typeof previousWakeAt === 'number' && at >= previousWakeAt) return true;
  return now - at <= SIM_DAY_MS;
}

function fmtDayTime(at) {
  const day = Math.floor(at / SIM_DAY_MS) + 1;
  const inDay = at % SIM_DAY_MS;
  const hour = Math.floor(inDay / 3_600_000);
  const minute = Math.floor((inDay % 3_600_000) / 60_000);
  return `Day ${day} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function buildAgreementItems(state, actorId, now, previousWakeAt) {
  const items = [];
  const history = state.agreementHistory ?? new Map();

  for (const agreement of state.agreements.values()) {
    if (!agreementInvolves(agreement, actorId)) continue;
    const otherId = agreementCounterparty(agreement, actorId);
    const otherTokens = residentNameTokens(state, otherId).concat(
      (agreement.legs ?? [])
        .filter((leg) => leg.from === actorId || leg.to === actorId)
        .flatMap((leg) => residentNameTokens(state, leg.from === actorId ? leg.to : leg.from)),
    );
    const uniqueOtherTokens = [...new Set(otherTokens)];
    const terms = String(agreement.text ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    const parties = [agreement.proposerId, agreement.counterpartyId].filter(Boolean);
    const baseMatch = {
      idAny: [agreement.id],
      groups: uniqueOtherTokens.length > 0 ? [uniqueOtherTokens] : [],
      mode: 'id-and-groups',
    };

    if (agreement.status === 'open' && (agreement.expiresAt == null || agreement.expiresAt > now)) {
      const waitingOnActor = agreement.counterpartyId === actorId;
      const dueSoon = agreement.expiresAt != null && agreement.expiresAt <= now + SIM_DAY_MS;
      items.push(
        makeItem({
          id: `agreement:${agreement.id}`,
          kind: 'pending_agreement',
          categories: [
            'commitment',
            ...(waitingOnActor ? ['pending_reply'] : ['pending_proposal']),
            ...(dueSoon ? ['due_soon'] : []),
          ],
          sections: waitingOnActor
            ? ['待你回应', '此刻有关的事实']
            : ['我的利害账', '此刻有关的事实'],
          text: `待答约定 ${agreement.id}（${waitingOnActor ? '对方等你回应' : '等对方回应'}）：${terms}`,
          evidence: {
            agreementId: agreement.id,
            status: agreement.status,
            proposedAt: agreement.proposedAt,
            expiresAt: agreement.expiresAt,
            dueSoon,
            parties,
            text: terms,
          },
          match: baseMatch,
          partyIds: parties,
          source: {
            kind: 'AgreementChanged',
            id: agreement.id,
            at: agreement.decidedAt ?? agreement.proposedAt,
          },
        }),
      );
      continue;
    }

    if (agreement.status === 'accepted' && agreementLegsActive(agreement, now)) {
      // If a new employment was terminated via EnterpriseEmployeeLeft/LaidOff/PublicJobLeft,
      // agreementLegsActive alone would still see the old employ leg. Check current employment
      // state: an employ leg is active only while that employee still has the matching job or
      // when no departure event has cancelled it.
      const employLegs = (agreement.legs ?? []).filter((leg) => leg.kind === 'employ');
      let active = !employLegs.length;
      for (const leg of employLegs) {
        const map = state.employments.get(leg.to);
        const activeEmployment = map
          ? [...map.values()].some(
              (employment) =>
                employment.agreementId === agreement.id ||
                (employment.enterpriseId &&
                  employment.enterpriseId === leg.enterpriseId &&
                  employment.employerId === leg.from),
            )
          : false;
        if (activeEmployment) active = true;
      }
      if (
        (agreement.legs ?? []).some(
          (leg) => leg.kind === 'pay-every' && (leg.until == null || leg.until > now),
        )
      ) {
        active = true;
      }
      if (!active) continue;
      const dueSoon = (agreement.legs ?? []).some(
        (leg) => leg.due != null && leg.due > now && leg.due <= now + SIM_DAY_MS,
      );
      items.push(
        makeItem({
          id: `agreement:${agreement.id}`,
          kind: 'active_agreement',
          categories: ['commitment', ...(dueSoon ? ['due_soon'] : [])],
          sections: ['我的利害账', '有约要履行', '此刻有关的事实'],
          text: `有效约定 ${agreement.id}：${terms}`,
          evidence: {
            agreementId: agreement.id,
            status: agreement.status,
            decidedAt: agreement.decidedAt,
            legs: agreement.legs,
            parties,
            text: terms,
          },
          match: baseMatch,
          partyIds: parties,
          source: {
            kind: 'AgreementChanged',
            id: agreement.id,
            at: agreement.decidedAt ?? agreement.proposedAt,
          },
        }),
      );
      continue;
    }

    const entries = history.get(agreement.id) ?? [];
    const lastEntry = entries.at(-1);
    if (
      lastEntry &&
      ['declined', 'expired', 'cancelled', 'withdrawn'].includes(
        lastEntry.change ?? agreement.status,
      ) &&
      recentEnough(lastEntry.at, now, previousWakeAt)
    ) {
      const change = lastEntry.change ?? agreement.status;
      const changeTokens = {
        declined: ['没答应', '拒绝', '婉拒', '没接受'],
        expired: ['过期', '失效', '自动过期'],
        cancelled: ['取消', '撤'],
        withdrawn: ['撤回', '撤'],
      }[change] ?? [change];
      items.push(
        makeItem({
          id: `agreement_change:${agreement.id}:${change}`,
          kind: 'agreement_change',
          categories: ['change', 'commitment'],
          sections: ['我的利害账', '待你回应', '此刻有关的事实'],
          text: `约定变更 ${agreement.id}：${change} — ${terms}`,
          evidence: {
            agreementId: agreement.id,
            change,
            at: lastEntry.at,
            status: agreement.status,
          },
          match: {
            idAny: [agreement.id],
            groups: [
              uniqueOtherTokens.length > 0
                ? uniqueOtherTokens
                : parties.map((p) => displayName(state, p)),
              changeTokens,
            ],
            mode: 'id-and-groups',
          },
          partyIds: parties,
          source: { kind: 'AgreementChanged', id: agreement.id, change, at: lastEntry.at },
        }),
      );
    }
  }
  return items;
}

function buildObligationItems(state, actorId, now, previousWakeAt) {
  const items = [];
  const history = state.obligationHistory ?? new Map();
  for (const obligation of state.obligations.values()) {
    if (!obligationInvolves(obligation, actorId)) continue;
    const otherId = obligationOtherParty(obligation, actorId);
    const otherTokens = residentNameTokens(state, otherId);
    const amount = obligationAmountYuan(obligation);
    const amountTokens = formatYuanTokens(amount);
    const amountNumberRequirement = amountTokens.length > 0 ? [amountTokens] : [];
    const isDebtor = obligation.debtorId === actorId;
    const status = obligation.status;
    const entries = history.get(obligation.id) ?? [];
    const everDefaulted =
      obligation._everDefaulted ||
      entries.some((entry) => entry.change === 'defaulted' || entry.status === 'defaulted');
    const sourceId = obligation.source?.id ?? obligation.id;
    const contentText =
      typeof obligation.content === 'string'
        ? obligation.content
        : JSON.stringify(obligation.content ?? {});
    const description = `${displayName(state, obligation.debtorId)} 欠 ${displayName(state, obligation.creditorId)}${
      amount != null ? ` ${amount} 元` : ''
    }（${obligation.id}，来源 ${sourceId}）：${contentText}`;

    if (everDefaulted) {
      const remedied =
        ['fulfilled', 'discharged', 'forgiven', 'extended'].includes(status) ||
        entries.some((entry) =>
          ['fulfilled', 'discharged', 'forgiven', 'extended'].includes(entry.change),
        );
      const latest = entries.at(-1);
      const remedyText = remedied
        ? ({
            fulfilled: '已履行/已补齐',
            discharged: '已裁定免除',
            forgiven: '已谅解',
            extended: '已展期',
          }[status] ?? '已有补救')
        : '';
      const progressEntries = entries.filter((entry) => entry.at != null);
      const breachAt = progressEntries.find(
        (entry) => entry.change === 'defaulted' || entry.status === 'defaulted',
      )?.at;
      const recent = recentEnough(latest?.at, now, previousWakeAt);
      items.push(
        makeItem({
          id: `obligation:${obligation.id}`,
          kind: 'breach_remedy',
          categories: ['breach_remedy', ...(recent ? ['change'] : [])],
          sections: ['我的利害账', '待你回应', '此刻有关的事实'],
          text: `违约与补救（不得拆开）${obligation.id}：${description}${breachAt != null ? `；违约于 ${fmtDayTime(breachAt)}` : ''}${
            remedyText ? `；补救：${remedyText}` : '；尚未补救'
          }`,
          evidence: {
            obligationId: obligation.id,
            status,
            everDefaulted: true,
            remedied,
            remedyText,
            breachAt,
            dueAt: obligation.dueAt,
            amount,
            otherPartyId: otherId,
            description,
            history: entries.map((entry) => ({
              at: entry.at,
              change: entry.change,
              status: entry.status,
            })),
          },
          match: {
            idAny: [
              obligation.id,
              ...(obligation.source?.kind === 'agreement' && obligation.source?.id
                ? [obligation.source.id]
                : []),
            ],
            groups: [
              otherTokens.length > 0 ? otherTokens : [displayName(state, otherId)],
              remedied
                ? [...new Set([remedyText, '已补齐', '已履行', '已结清', '补救', '补齐', '履行'])]
                : ['违约', '未履行', '拖欠'],
            ],
            numbers: amountNumberRequirement,
            mode: 'id-and-groups',
            requireRemedyKeyword: remedied,
            requireBreachKeyword: true,
          },
          partyIds: [obligation.debtorId, obligation.creditorId].filter(Boolean),
          source: {
            kind: 'ObligationChanged',
            id: obligation.id,
            at: latest?.at ?? obligation.createdAt,
            history: entries.map((entry) => ({ at: entry.at, change: entry.change })),
          },
        }),
      );
      continue;
    }

    if (status === 'open' || status === 'extended' || status === 'overdue') {
      const content = obligation.content ?? {};
      const sourceKind = obligation.source?.kind;
      // Recurring wage accruals (kind "wages") mirror an accepted employment agreement.
      // The agreement item already carries occupation/workplace/wage terms; reporting the
      // mirror as a separate open debt would double count the same commitment.
      if (
        content.kind === 'wages' &&
        obligation.dueAt != null &&
        obligation.dueAt > now + SIM_DAY_MS &&
        !entries.some((entry) => entry.change === 'defaulted' || entry.status === 'defaulted')
      ) {
        const sourceAgreement = state.agreements.get(obligation.source?.id);
        if (sourceAgreement?.status === 'accepted') continue;
      }
      void sourceKind;
      const overdue = obligation.dueAt != null && obligation.dueAt <= now;
      const dueSoon = obligation.dueAt != null && obligation.dueAt <= now + SIM_DAY_MS;
      const unpaid = amount == null || amount > 0;
      items.push(
        makeItem({
          id: `obligation:${obligation.id}`,
          kind: 'obligation',
          categories: [
            ...(unpaid ? ['unpaid_amount'] : []),
            ...(dueSoon ? ['due_soon'] : []),
            ...(overdue ? ['overdue'] : []),
            'commitment',
          ],
          sections: [
            ...(isDebtor ? ['待你回应'] : []),
            '我的利害账',
            '有约要履行',
            '此刻有关的事实',
          ],
          text: `未结义务 ${obligation.id}（${isDebtor ? '你欠对方' : '对方欠你'}，${status}）：${description}${
            obligation.dueAt != null ? `，${fmtDayTime(obligation.dueAt)} 到期` : ''
          }`,
          evidence: {
            obligationId: obligation.id,
            status,
            isDebtor,
            dueAt: obligation.dueAt,
            overdue,
            dueSoon,
            amount,
            otherPartyId: otherId,
            description,
          },
          match: {
            // The old brief sometimes names the source agreement (A29) and amount rather than
            // the derived obligation id (A29.2); both identify the same necessary fact.
            idAny: [
              obligation.id,
              ...(obligation.source?.kind === 'agreement' && obligation.source?.id
                ? [obligation.source.id]
                : []),
            ],
            groups: [otherTokens.length > 0 ? otherTokens : [displayName(state, otherId)]],
            numbers: amountNumberRequirement,
            mode: 'id-and-groups',
          },
          partyIds: [obligation.debtorId, obligation.creditorId].filter(Boolean),
          source: { kind: 'ObligationChanged', id: obligation.id, at: obligation.createdAt ?? now },
        }),
      );
      continue;
    }

    // Settled obligations without a default are relevant when changed since the last wake
    // (or recently): cancellations / extensions / fulfillments are necessary "changes".
    // System-generated workplace support tabs (source.kind === "support") are routine
    // settlement rows, not negotiated commitments; only their open/defaulted state matters.
    const latest = entries.at(-1);
    if (
      latest &&
      obligation.source?.kind !== 'support' &&
      ['fulfilled', 'discharged', 'forgiven', 'extended', 'cancelled'].includes(status) &&
      recentEnough(latest.at, now, previousWakeAt)
    ) {
      const changeTokens = {
        fulfilled: ['已履行', '已结清', '已付', '履行'],
        discharged: ['免除', '撤销', '解除', '裁定'],
        forgiven: ['谅解', '免除'],
        extended: ['展期', '延期', '延长'],
        cancelled: ['取消', '撤销', '撤回'],
      }[status] ?? [status];
      items.push(
        makeItem({
          id: `obligation_change:${obligation.id}:${status}`,
          kind: 'obligation_change',
          categories: ['change', 'commitment'],
          sections: ['我的利害账', '待你回应', '此刻有关的事实'],
          text: `义务变更 ${obligation.id}：${description}；${status}`,
          evidence: { obligationId: obligation.id, status, at: latest.at, otherPartyId: otherId },
          match: {
            idAny: [
              obligation.id,
              ...(obligation.source?.kind === 'agreement' && obligation.source?.id
                ? [obligation.source.id]
                : []),
            ],
            groups: [
              otherTokens.length > 0 ? otherTokens : [displayName(state, otherId)],
              changeTokens,
            ],
            numbers: amountNumberRequirement,
            mode: 'id-and-groups',
          },
          partyIds: [obligation.debtorId, obligation.creditorId].filter(Boolean),
          source: { kind: 'ObligationChanged', id: obligation.id, at: latest.at },
        }),
      );
    }
  }
  return items;
}

function buildCaseItems(state, actorId, now, previousWakeAt) {
  const items = [];
  const history = state.caseHistory ?? new Map();
  for (const kase of state.cases.values()) {
    const involved =
      kase.filerId === actorId ||
      kase.respondentId === actorId ||
      kase.judgeId === actorId ||
      (kase.parties ?? []).includes(actorId);
    if (!involved) continue;
    const otherId =
      actorId === kase.filerId
        ? kase.respondentId
        : actorId === kase.respondentId
          ? kase.filerId
          : kase.filerId;
    const otherTokens = residentNameTokens(state, otherId);
    const entries = history.get(kase.id) ?? [];
    const latest = entries.at(-1);
    if (kase.status === 'open' || kase.status === 'answered' || kase.status === 'judging') {
      const actorIsJudge = kase.judgeId === actorId;
      items.push(
        makeItem({
          id: `case:${kase.id}`,
          kind: 'case_pending',
          categories: ['pending_reply', 'commitment'],
          sections: ['待你回应', '此刻有关的事实'],
          text: `待处理案件 ${kase.id}：${actorIsJudge ? '需要裁决' : '需要答辩'} ${kase.id}，${
            otherTokens.join('/') || '当事人'
          }，${String(kase.claim ?? kase.subject ?? '').slice(0, 120)}`,
          evidence: {
            caseId: kase.id,
            status: kase.status,
            filedAt: kase.filedAt,
            actorIsJudge,
            otherPartyId: otherId,
          },
          match: {
            idAny: [kase.id],
            groups: [
              otherTokens.length > 0 ? otherTokens : [displayName(state, otherId)],
              actorIsJudge ? ['裁决', '判'] : ['答辩', '回应', '诉'],
            ],
            mode: 'id-and-groups',
          },
          partyIds: [kase.filerId, kase.respondentId, kase.judgeId].filter(Boolean),
          source: { kind: 'CaseChanged', id: kase.id, at: kase.filedAt ?? latest?.at },
        }),
      );
    } else if (latest && recentEnough(latest.at, now, previousWakeAt)) {
      const changeTokens = {
        ruled: ['判', '裁决', '判词'],
        withdrawn: ['撤诉', '撤回'],
        dismissed: ['驳回', '撤'],
      }[kase.status] ?? [kase.status];
      items.push(
        makeItem({
          id: `case_change:${kase.id}:${kase.status}`,
          kind: 'case_change',
          categories: ['change', 'commitment'],
          sections: ['待你回应', '我的利害账', '此刻有关的事实'],
          text: `案件变化 ${kase.id}：${kase.status}（${latest.at != null ? fmtDayTime(latest.at) : ''}）`,
          evidence: { caseId: kase.id, status: kase.status, at: latest.at },
          match: {
            idAny: [kase.id],
            groups: [
              otherTokens.length > 0 ? otherTokens : [displayName(state, otherId)],
              changeTokens,
            ],
            mode: 'id-and-groups',
          },
          partyIds: [kase.filerId, kase.respondentId, kase.judgeId].filter(Boolean),
          source: { kind: 'CaseChanged', id: kase.id, change: kase.status, at: latest.at },
        }),
      );
    }
  }
  return items;
}

function buildUnreadMessageItems(state, wake, actorId, now) {
  const items = [];
  const seen = new Set();
  for (const messageId of wake.unreadMessageIds ?? []) {
    if (!messageId || seen.has(messageId)) continue;
    seen.add(messageId);
    const message = state.messages.get(messageId);
    if (!message) continue;
    if (message.recipientId !== actorId) continue;
    const senderName = displayName(state, message.senderId);
    const content = String(message.content ?? '');
    const prefixLength = Math.min(content.length, 8);
    const prefix = content.slice(0, prefixLength);
    items.push(
      makeItem({
        id: `message:${messageId}`,
        kind: 'unread_message',
        categories: ['unread_message', 'pending_reply'],
        sections: ['未读私信', '此刻感知', '眼前的人和事', '此刻有关的事实'],
        text: `未读私信 ${senderName}（${message.senderId}）：${content}`,
        evidence: {
          messageId,
          senderId: message.senderId,
          senderName,
          recipientId: message.recipientId,
          sentAt: message.sentAt,
          content,
          prefix,
        },
        match: {
          messageId,
          senderName,
          senderTokens: residentNameTokens(state, message.senderId),
          content,
          prefix,
          groups: [[prefix], [senderName, message.senderId]],
        },
        partyIds: [message.senderId, message.recipientId].filter(Boolean),
        source: { kind: 'MessageSent', id: messageId, at: message.sentAt ?? message._sequence },
      }),
    );
  }
  return items;
}

function buildReminderItems(state, wake, actorId, now) {
  const items = [];
  const wakeReason = String(wake.wakeReason ?? '');
  if (wakeReason.startsWith('reminder:')) {
    const text = wakeReason.slice('reminder:'.length).trim();
    if (text) {
      const prefix = text.slice(0, Math.min(12, text.length));
      items.push(
        makeItem({
          id: `reminder:wake:${wake.turnId ?? now}`,
          kind: 'reminder',
          categories: ['reminder', 'due_reminder'],
          sections: ['为什么醒', '此刻有关的事实'],
          text: `到点提醒：${text}`,
          evidence: { reminderText: text, wakeReason, at: now },
          match: {
            groups: [[prefix, text]],
            mode: 'groups',
          },
          partyIds: [actorId],
          source: { kind: 'wakeReason', wakeReason, at: now },
        }),
      );
    }
  }
  return items;
}

function buildBodyItems(state, actorId, now) {
  const items = [];
  const body = state.body.get(actorId);
  const ill = Boolean(state.illness.get(actorId));
  const health = body?.health;
  const satiety = body?.satiety;
  const healthUrgent = typeof health === 'number' && health <= 40;
  const satietyUrgent = typeof satiety === 'number' && satiety <= 20;
  if (!healthUrgent && !satietyUrgent && !ill) return items;
  const parts = [];
  if (healthUrgent) parts.push(`健康 ${health.toFixed(1)} 偏低`);
  if (satietyUrgent) parts.push(`饱腹 ${satiety.toFixed(1)} 过低`);
  if (ill) parts.push('生病了');
  items.push(
    makeItem({
      id: `body:${actorId}`,
      kind: 'body_urgent',
      categories: ['body_urgent'],
      sections: ['此刻的你', '此刻感知', '此刻有关的事实'],
      text: `身体紧急事实：${parts.join('，')}`,
      evidence: {
        healthUrgent,
        satietyUrgent,
        ill,
        health: health ?? null,
        satiety: satiety ?? null,
        at: body?.at ?? null,
      },
      match: {
        special: 'body',
        bodyState: {
          healthUrgent,
          satietyUrgent,
          ill,
          health: health ?? null,
          satiety: satiety ?? null,
        },
      },
      partyIds: [actorId],
      source: { kind: 'PhysiologyChanged/ResidentIllnessChanged', at: body?.at ?? now },
    }),
  );
  return items;
}

function buildAuthorityAndWageItems(state, actorId, now) {
  const items = [];
  for (const [officeId, residentId] of state.offices) {
    if (residentId !== actorId) continue;
    const titles = OFFICE_TITLES[officeId] ?? [officeId];
    items.push(
      makeItem({
        id: `authority:${officeId}:${actorId}`,
        kind: 'authority',
        categories: ['authority_permission'],
        sections: ['此刻的你', '我是谁', '此刻有关的事实'],
        text: `职权：${titles[0]}（${officeId}）`,
        evidence: { officeId, residentId: actorId },
        match: {
          groups: [titles],
          mode: 'groups',
        },
        partyIds: [actorId],
        source: { kind: 'PublicOfficeAppointed/PublicOfficesSettled', officeId, at: now },
      }),
    );
  }

  const employments = state.employments.get(actorId);
  if (employments) {
    for (const employment of employments.values()) {
      const occupation = employment.occupationName ?? '雇员';
      const workplace = employment.workplaceName ?? employment.enterpriseId ?? '镇上';
      const dailyCents = employment.dailyCents;
      const dailyYuan = typeof dailyCents === 'number' ? dailyCents / 100 : undefined;
      const tokens = [occupation];
      if (workplace && workplace !== occupation) tokens.push(workplace);
      if (employment.enterpriseId) tokens.push(employment.enterpriseId);
      const numbers = [];
      if (typeof dailyYuan === 'number' && Number.isFinite(dailyYuan)) {
        numbers.push(dailyYuan);
        if (!Number.isInteger(dailyYuan)) numbers.push(dailyYuan.toFixed(1));
      }
      items.push(
        makeItem({
          id: `employment:${actorId}:${employment.enterpriseId ?? employment.occupationName ?? workplace}`,
          kind: 'employment_wage',
          categories: ['authority_permission', 'wage_terms'],
          sections: ['此刻的你', '我的利害账', '我是谁', '此刻有关的事实'],
          text: `工作与工资条款：${occupation}，${workplace}${
            dailyYuan != null ? `，日薪 ${dailyYuan} 元` : ''
          }`,
          evidence: {
            occupationName: occupation,
            workplaceName: workplace,
            enterpriseId: employment.enterpriseId ?? null,
            employerId: employment.employerId ?? null,
            dailyCents: dailyCents ?? null,
            dailyYuan: dailyYuan ?? null,
            agreementId: employment.agreementId ?? null,
          },
          match: {
            groups: [tokens],
            numbers,
            mode: 'groups',
          },
          partyIds: [actorId, employment.employerId].filter(Boolean),
          source: {
            kind: employment.agreementId ? 'AgreementChanged/employ' : 'manifest/job-event',
            agreementId: employment.agreementId,
            at: employment.startedAt ?? now,
          },
        }),
      );
    }
  }
  return items;
}

function normalizeHandItem(item, state) {
  const categories =
    Array.isArray(item.categories) && item.categories.length > 0
      ? item.categories
      : [item.kind ?? 'annotated_fact'];
  return {
    id: item.id,
    kind: item.kind ?? categories[0],
    categories,
    sections: item.sections ?? ['此刻有关的事实'],
    text: item.text ?? item.evidenceText ?? item.id,
    evidence: item.evidence ?? item.evidenceText ?? {},
    match: item.match ?? {
      groups: item.requiredTokens ? [item.requiredTokens] : [],
      numbers: item.requiredNumbers ?? [],
      mode: item.requiredTokens ? 'groups' : 'groups',
    },
    partyIds: item.partyIds ?? [],
    source: item.source ?? { kind: 'hand-annotation' },
    handAnnotated: true,
  };
}

export function enumerateWake(state, wake, options = {}) {
  const actorId = wake.actorId;
  const now = typeof wake.at === 'number' ? wake.at : state.lastAt;
  const previousWakeAt = options.previousWakeAt;
  const items = [
    ...buildUnreadMessageItems(state, wake, actorId, now),
    ...buildAgreementItems(state, actorId, now, previousWakeAt),
    ...buildObligationItems(state, actorId, now, previousWakeAt),
    ...buildCaseItems(state, actorId, now, previousWakeAt),
    ...buildReminderItems(state, wake, actorId, now),
    ...buildAuthorityAndWageItems(state, actorId, now),
    ...buildBodyItems(state, actorId, now),
  ];
  for (const annotated of options.handAnnotations?.items ?? []) {
    if (annotated.actorId && annotated.actorId !== actorId) continue;
    if (
      annotated.validFromSequence != null &&
      wake.sequence != null &&
      annotated.validFromSequence > wake.sequence
    )
      continue;
    if (
      annotated.validUntilSequence != null &&
      wake.sequence != null &&
      annotated.validUntilSequence <= wake.sequence
    )
      continue;
    if (annotated.validFromAt != null && annotated.validFromAt > now) continue;
    items.push(normalizeHandItem(annotated, state));
  }
  const deduped = [];
  const seen = new Set();
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    deduped.push(item);
  }
  return {
    items: deduped,
    forbiddenLeaks: options.handAnnotations?.forbiddenLeaks ?? [],
    handNotes: options.handAnnotations?.notes ?? [],
  };
}

/**
 * Enumerate necessary items for a fixture from raw committed records plus hand annotations.
 */
export function enumerateNecessaryItems({
  records = [],
  wake,
  names = {},
  initialState = {},
  previousWakeAt,
  handAnnotations = {},
}) {
  const state = createReplayState({ names, initialState });
  for (const record of records) {
    if (
      wake.sequence != null &&
      typeof record.sequence === 'number' &&
      record.sequence >= wake.sequence
    ) {
      // Records at the same sequence as wake are not yet committed before the wake.
      if (record.sequence > wake.sequence) break;
      if (record.sequence === wake.sequence && record.capability !== 'schedule.remind') continue;
    }
    if (
      wake.sequence == null &&
      typeof record.at === 'number' &&
      typeof wake.at === 'number' &&
      record.at > wake.at
    ) {
      continue;
    }
    applyCommittedRecord(state, record);
  }
  return enumerateWake(state, wake, { previousWakeAt, handAnnotations });
}
