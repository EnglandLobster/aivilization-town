/**
 * The town's adjustable policies as one flat table: a key, its value in ordinary units, the range
 * and who may change it. `query_table(topic="gov")` lists it, and `propose_bill` / `decree` name a
 * key and a new value; the complete legal action (every other term as it stands, the revision it
 * was read at) is built here from the committed policy, so a resident never has to restate a whole
 * tax law to change one rate.
 */
import { wireKey } from './wireFormat';
import {
  PUBLIC_SECTOR_TAX_PARAMETER_VERSION,
  PUBLIC_STATE_OWNED_BOUNDS,
  publicParameterRevision,
  sameSetting,
  valueAt,
  type PublicAction,
  type SettingPath,
  type TownRuleEntry,
  type TownRuleValue,
} from '@aivilization/governance';
import {
  sectorTaxScheduleOf,
  standingStateOwnedTerms,
  standingTownRuleTerms,
  stateOwnedManagers,
  stateOwnedRecordOf,
  townRuleValue,
  type WorldCommandPolicies,
} from '@aivilization/world';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { aiErr, centsToYuan, residentNameOf, yuanToCents, type AiToolErr } from './selfHeal';

type PolicyContext = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
};
type ReadValue<T> = { readonly value: T } | { readonly expected: string };

export type PublicPolicy = {
  readonly key: string;
  readonly name: string;
  readonly value: string;
  readonly unit: string;
  readonly allowed: string;
  /** decree: the office holder may set it alone; vote: only residents by vote; fixed: nobody. */
  readonly changedBy: 'decree' | 'vote' | 'fixed';
  readonly kind: PublicAction['kind'];
  /** Where in the terms of its kind it stands, and that value as it is written here. */
  readonly path: SettingPath;
  readonly write: (value: unknown) => string;
  /** The action that sets this policy to what the text says, or what the text should look like. */
  readonly set: (text: string) => ReadValue<PublicAction>;
  /** The value a text means, where it is said otherwise than it is given (somebody, by their ID). */
  readonly said?: (text: string) => string;
};

const DAYS_PER_YEAR = 365;
const trimZeros = (value: number): string => String(Math.round(value * 10_000) / 10_000);

function numberIn(text: string, min: number, max: number, whole = false): ReadValue<number> {
  const value = Number(text.trim().replace(/%$|元$/u, ''));
  return Number.isFinite(value) &&
    value >= min &&
    value <= max &&
    (!whole || Number.isInteger(value))
    ? { value }
    : { expected: `${min}～${max} 的${whole ? '整数' : '数字'}` };
}

const then = <A, B>(read: ReadValue<A>, next: (value: A) => B): ReadValue<B> =>
  'value' in read ? { value: next(read.value) } : read;

function percentPolicy(input: {
  readonly key: string;
  readonly name: string;
  readonly rate: number;
  /** Percent on the page to one of the rate as the terms have it. */
  readonly scale?: number;
  readonly max: number;
  readonly kind: PublicAction['kind'];
  readonly path: SettingPath;
  readonly action: (rate: number) => PublicAction;
}): PublicPolicy {
  const { key, name, rate, scale = 100, max, kind, path, action } = input;
  const write = (value: unknown) => trimZeros((value as number) * scale);
  return {
    key,
    name,
    value: write(rate),
    unit: '%',
    allowed: `0～${max}`,
    changedBy: 'decree',
    kind,
    path,
    write,
    set: (text) => then(numberIn(text, 0, max), (percent) => action(percent / scale)),
  };
}

/** What an action changes, said in it, so that whatever else is decided meanwhile stands. */
const changing = (path: SettingPath, action: PublicAction): PublicAction =>
  ({ ...action, change: path }) as PublicAction;

const SECTOR_TAX_LABELS: Readonly<Record<string, string>> = {
  agriculture: '农业',
  'food-processing': '食品加工',
  catering: '餐饮',
  timber: '木材',
  'building-materials': '建材',
  carpentry: '木工',
  textiles: '纺织',
  'light-industry': '轻工',
  machinery: '机械',
  energy: '能源',
  repair: '修理',
  logistics: '物流',
  retail: '零售',
  services: '服务',
  'personal-service': '生活服务',
  'public-service': '公共服务',
  health: '医疗',
  education: '教育',
};

function taxPolicies({ state, policies }: PolicyContext): readonly PublicPolicy[] {
  const tax = policies.tax;
  if (tax === undefined) return [];
  const { dividendTaxRate } = tax;
  // Money inside public terms is written in 元, like every amount a resident gives.
  const incomeTaxBrackets = tax.incomeTaxBrackets.map((bracket) => ({
    ...bracket,
    upToAmount: bracket.upToAmount === null ? null : centsToYuan(bracket.upToAmount),
  }));
  const setTax = (
    path: SettingPath,
    change: Partial<Extract<PublicAction, { kind: 'set-tax' }>['terms']>,
  ) =>
    changing(path, {
      kind: 'set-tax',
      expectedRevision: state.world.governance?.revision ?? 0,
      terms: {
        incomeTaxBrackets,
        ...(dividendTaxRate === undefined ? {} : { dividendTaxRate }),
        ...change,
      },
    });
  return [
    percentPolicy({
      key: 'tax.dividend_percent',
      name: '分红税',
      rate: dividendTaxRate ?? 0,
      path: ['dividendTaxRate'],
      max: 100,
      kind: 'set-tax',
      action: (rate) => setTax(['dividendTaxRate'], { dividendTaxRate: rate }),
    }),
    ...incomeTaxBrackets.map((bracket, index) => {
      const path = ['incomeTaxBrackets', index, 'rate'];
      const floor = index === 0 ? 0 : incomeTaxBrackets[index - 1]!.upToAmount;
      return percentPolicy({
        key: `tax.income_bracket_${index + 1}_percent`,
        name: `工资税：日薪 ${floor} 元${bracket.upToAmount === null ? '以上' : `～${bracket.upToAmount} 元`}的部分`,
        rate: bracket.rate,
        path,
        max: 100,
        kind: 'set-tax',
        action: (rate) =>
          setTax(path, {
            incomeTaxBrackets: incomeTaxBrackets.map((entry, i) =>
              i === index ? { ...entry, rate } : entry,
            ),
          }),
      });
    }),
  ];
}

function sectorTaxPolicies({ state, manifest }: PolicyContext): readonly PublicPolicy[] {
  const definition = manifest.townDefinition;
  const seed = definition?.w2?.sectorTax ?? definition?.w1?.sectorTax;
  const authority = state.world.publicGovernance?.authority;
  if (seed === undefined || authority === undefined) return [];
  const schedule = sectorTaxScheduleOf(state.world, seed);
  const revision = publicParameterRevision(
    authority.proposals,
    'set-sector-tax',
    authority.offices?.acts,
  );
  const baseItems = schedule.items.map((item) => ({
    industryTag: item.industryTag,
    rate: item.rate,
    threshold: item.threshold,
  }));
  return schedule.items.flatMap((item, index) => {
    if (item.rate <= 0) return [];
    const path: SettingPath = ['items', index, 'rate'];
    return [
      percentPolicy({
        key: `sector_tax.${item.industryTag}_percent`,
        name: `${SECTOR_TAX_LABELS[item.industryTag] ?? item.industryTag}行业月税（月营业额超${trimZeros(centsToYuan(item.threshold))}元起征）`,
        rate: item.rate,
        max: 100,
        kind: 'set-sector-tax',
        path,
        action: (rate) =>
          changing(path, {
            kind: 'set-sector-tax',
            expectedRevision: revision,
            terms: {
              version: PUBLIC_SECTOR_TAX_PARAMETER_VERSION,
              items: baseItems.map((one, i) => (i === index ? { ...one, rate } : one)),
            },
          }),
      }),
    ];
  });
}

/** The town's own firms: what they may ask, what the treasury makes up, and who is in charge. */
function townFirmPolicies({ state, manifest }: PolicyContext): readonly PublicPolicy[] {
  const { world } = state;
  const standing = standingStateOwnedTerms(world);
  const authority = world.publicGovernance?.authority;
  if (standing === undefined || authority === undefined) return [];
  const expectedRevision = publicParameterRevision(
    authority.proposals,
    'set-state-owned',
    authority.offices?.acts,
  );
  return Object.entries(standing.enterprises).flatMap(([firmId, terms]) => {
    const firm = world.enterprises[firmId]!;
    const { commodity } = stateOwnedRecordOf(world, firmId)!;
    type Term = keyof typeof terms;
    const pathTo = (term: Term): SettingPath => ['enterprises', firmId, term];
    // Money inside public terms is written in 元, like every amount a resident gives.
    const inYuan = Object.fromEntries(
      Object.entries(standing.enterprises).map(([id, one]) => [
        id,
        {
          ...one,
          dailySubsidyCap: centsToYuan(one.dailySubsidyCap),
          cashFloor: centsToYuan(one.cashFloor),
          minPrice: centsToYuan(one.minPrice),
          maxPrice: centsToYuan(one.maxPrice),
        },
      ]),
    );
    const setting = (term: Term, value: number | string): PublicAction =>
      changing(pathTo(term), {
        kind: 'set-state-owned',
        expectedRevision,
        terms: {
          ...standing,
          enterprises: { ...inYuan, [firmId]: { ...inYuan[firmId]!, [term]: value } },
        },
      });
    const common = { changedBy: 'decree', kind: 'set-state-owned' } as const;
    const money = (
      term: Exclude<Term, 'managerAgentId'>,
      key: string,
      name: string,
      unit: string,
      [min, max]: readonly [number, number],
    ): PublicPolicy => ({
      ...common,
      key: `town_firm.${firmId}.${key}`,
      name: `「${firm.name}」${name}`,
      value: trimZeros(centsToYuan(terms[term])),
      unit,
      allowed: `${centsToYuan(min)}～${centsToYuan(max)}`,
      path: pathTo(term),
      write: (value) => trimZeros(centsToYuan(value as number)),
      set: (text) =>
        then(numberIn(text, centsToYuan(min), centsToYuan(max)), (yuan) => setting(term, yuan)),
    });
    const {
      maximumPrice,
      maximumDailySubsidyCap: mostSubsidy,
      maximumCashFloor: mostFloor,
    } = PUBLIC_STATE_OWNED_BOUNDS;
    const who = (id: string) => `${residentNameOf(state, id, manifest)}（${id}）`;
    const fit = stateOwnedManagers(world, firmId);
    const meant = (text: string) =>
      fit.find((id) => [id, who(id), residentNameOf(state, id, manifest)].includes(text.trim()));
    return [
      money('minPrice', 'min_price_yuan', `${commodity}价下限（店里定价不能低于它）`, '元/份', [
        1,
        terms.maxPrice,
      ]),
      money('maxPrice', 'max_price_yuan', `${commodity}价上限（店里定价不能高于它）`, '元/份', [
        terms.minPrice,
        maximumPrice,
      ]),
      money('cashFloor', 'subsidy_below_yuan', '店里现金少于多少，镇库每天补到这个数', '元', [
        0,
        mostFloor,
      ]),
      money('dailySubsidyCap', 'subsidy_most_yuan', '镇库一天最多补多少', '元/天', [
        0,
        mostSubsidy,
      ]),
      {
        ...common,
        key: `town_firm.${firmId}.manager`,
        name: `「${firm.name}」的管事人`,
        value: who(terms.managerAgentId),
        unit: '',
        allowed: `${fit.map(who).join('、')}（店里在册的人和现任镇长；要任命外面的人，镇长先接过来，招进店再任命）`,
        path: pathTo('managerAgentId'),
        write: (value) => who(String(value)),
        said: (text) => who(meant(text)!),
        set: (text) => {
          const person = meant(text);
          return person === undefined
            ? { expected: `店里在册的人或现任镇长的 ID：${fit.map(who).join('、')}` }
            : { value: setting('managerAgentId', person) };
        },
      },
    ];
  });
}

function reliefPolicies({ state }: PolicyContext): readonly PublicPolicy[] {
  const relief = state.world.publicRelief;
  if (relief === undefined) return [];
  const { terms, revision } = relief.current;
  const { maxAmount, maxBelow } = relief.policy;
  const setRelief = (change: Partial<typeof terms>): PublicAction =>
    changing(Object.keys(change), {
      kind: 'set-relief',
      expectedRevision: revision,
      terms: { ...terms, amount: centsToYuan(terms.amount), ...change },
    });
  const common = { changedBy: 'decree', kind: 'set-relief' } as const;
  return [
    {
      ...common,
      key: 'relief.amount_yuan',
      name: '每日救济金（0 为停发）',
      value: trimZeros(centsToYuan(terms.amount)),
      unit: '元/人/天',
      allowed: `0～${centsToYuan(maxAmount)}`,
      path: ['amount'],
      write: (value) => trimZeros(centsToYuan(value as number)),
      set: (text) =>
        then(numberIn(text, 0, centsToYuan(maxAmount)), (amount) => setRelief({ amount })),
    },
    {
      ...common,
      key: 'relief.below',
      name: '身体指标低于多少可领救济',
      value: String(terms.below),
      unit: '点',
      allowed: `0～${maxBelow}`,
      path: ['below'],
      write: String,
      set: (text) => then(numberIn(text, 0, maxBelow), (below) => setRelief({ below })),
    },
    {
      ...common,
      key: 'relief.axis',
      name: '救济看哪项身体指标',
      value: terms.axis,
      unit: '',
      allowed: 'satiety | energy | health',
      path: ['axis'],
      write: String,
      set: (text) =>
        text === 'satiety' || text === 'energy' || text === 'health'
          ? { value: setRelief({ axis: text }) }
          : { expected: 'satiety、energy 或 health' },
    },
  ];
}

function bankPolicies({ state }: PolicyContext): readonly PublicPolicy[] {
  const bank = state.world.publicBank;
  if (bank === undefined) return [];
  const setBank = (change: Partial<typeof bank.terms>): PublicAction =>
    changing(Object.keys(change), {
      kind: 'set-bank',
      expectedRevision: bank.revision,
      terms: { ...bank.terms, ...change },
    });
  return [
    percentPolicy({
      key: 'bank.deposit_rate_percent',
      name: '镇银行存款年利率',
      rate: bank.terms.depositDailyInterestRate,
      scale: DAYS_PER_YEAR * 100,
      path: ['depositDailyInterestRate'],
      max: 100,
      kind: 'set-bank',
      action: (rate) => setBank({ depositDailyInterestRate: rate }),
    }),
    percentPolicy({
      key: 'bank.loan_rate_percent',
      name: '镇银行贷款年利率',
      rate: bank.terms.loanDailyInterestRate,
      scale: DAYS_PER_YEAR * 100,
      path: ['loanDailyInterestRate'],
      max: 100,
      kind: 'set-bank',
      action: (rate) => setBank({ loanDailyInterestRate: rate }),
    }),
    percentPolicy({
      key: 'bank.reserve_percent',
      name: '镇银行准备金率',
      rate: bank.terms.reserveRatio,
      path: ['reserveRatio'],
      max: 100,
      kind: 'set-bank',
      action: (reserveRatio) => setBank({ reserveRatio }),
    }),
  ];
}

function readRuleValue(rule: TownRuleEntry, text: string): ReadValue<TownRuleValue> {
  const { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = rule.bounds ?? {};
  const list = () =>
    text
      .replace(/^\[|\]$/gu, '')
      .split(/[,，、]/u)
      .map((item) => item.trim())
      .filter((item) => item !== '');
  switch (rule.kind) {
    case 'integer':
      return numberIn(text, min, max, true);
    case 'cents':
      return then(
        numberIn(text, min / 100, max / 100),
        (yuan) => yuanToCents(yuan, { allowZero: true })!,
      );
    case 'boolean':
      return text === 'true' || text === 'false'
        ? { value: text === 'true' }
        : { expected: 'true 或 false' };
    case 'enum':
      return rule.bounds?.options?.includes(text) === true
        ? { value: text }
        : { expected: (rule.bounds?.options ?? []).join(' | ') };
    case 'text':
      return { value: text };
    case 'text-list':
      return { value: list() };
    case 'integer-list': {
      const numbers = list().map(Number);
      return numbers.every((n) => Number.isInteger(n) && n >= min && n <= max)
        ? { value: numbers }
        : { expected: `用逗号隔开的 ${min}～${max} 整数，如 1,4,7` };
    }
    case 'record':
      return { expected: '这项规则结构复杂，暂时只能查看' };
  }
}

function ruleValueText(rule: TownRuleEntry, value: TownRuleValue | undefined): string {
  if (value === undefined) return '';
  if (rule.kind === 'cents') return trimZeros(centsToYuan(value as number));
  if (Array.isArray(value)) return value.join(',');
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function allowedText(rule: TownRuleEntry): string {
  const { min, max, options } = rule.bounds ?? {};
  if (options !== undefined) return options.join(' | ');
  const scale = rule.kind === 'cents' ? 100 : 1;
  return min === undefined || max === undefined ? '' : `${min / scale}～${max / scale}`;
}

function townRulePolicies({ state, manifest }: PolicyContext): readonly PublicPolicy[] {
  const rules = manifest.townDefinition?.gen2?.townRules;
  if (rules === undefined) return [];
  const authority = state.world.publicGovernance?.authority;
  return rules.rules.map((rule) => ({
    key: rule.key.split('.').map(wireKey).join('.'),
    name: rule.label.replace(/（分/u, '（元'),
    value: ruleValueText(rule, townRuleValue(rules, state.world, rule.key)),
    unit: rule.kind === 'cents' ? '元' : '',
    allowed: allowedText(rule),
    changedBy:
      rule.changeBy === 'mayor' ? 'decree' : rule.changeBy === 'referendum' ? 'vote' : 'fixed',
    kind: 'set-town-rule',
    path: ['values', rule.key],
    write: (value) => ruleValueText(rule, value as TownRuleValue),
    set: (text) =>
      then(readRuleValue(rule, text), (value) => {
        const standing = standingTownRuleTerms(rules, state.world);
        return changing(['values', rule.key], {
          kind: 'set-town-rule',
          expectedRevision: publicParameterRevision(
            authority?.proposals ?? {},
            'set-town-rule',
            authority?.offices?.acts,
          ),
          terms: { ...standing, values: { ...standing.values, [rule.key]: value } },
        });
      }),
  }));
}

export function publicPolicies(context: PolicyContext): readonly PublicPolicy[] {
  if (context.state.world.publicGovernance === undefined) return [];
  return [
    ...taxPolicies(context),
    ...sectorTaxPolicies(context),
    ...reliefPolicies(context),
    ...bankPolicies(context),
    ...townFirmPolicies(context),
    ...townRulePolicies(context),
  ];
}

/** What an office has announced and what is not in effect yet: each policy's new value, and when. */
export function announcedChange(
  { state }: PolicyContext,
  { kind, path, write }: PublicPolicy,
): { readonly value: string; readonly at: number } | undefined {
  const acts = Object.values(state.world.publicGovernance?.authority.offices?.acts ?? {});
  const act = acts.find(
    ({ status, action }) =>
      status === 'pending-notice' &&
      sameSetting(action, { kind, change: path } as unknown as PublicAction),
  );
  return act?.effectiveAt === undefined || !('terms' in act.action)
    ? undefined
    : { value: write(valueAt(act.action.terms, path)), at: act.effectiveAt };
}

/** The action that sets `key` to `text`, or why it cannot be set to that. */
export function policyChange(
  context: PolicyContext,
  key: string,
  text: string,
):
  | {
      readonly ok: true;
      readonly policy: PublicPolicy;
      readonly action: PublicAction;
      /** The new value with its unit. */
      readonly to: string;
    }
  | { readonly ok: false; readonly err: AiToolErr } {
  const all = publicPolicies(context);
  const policy = all.find((entry) => entry.key === key);
  if (policy === undefined)
    return {
      ok: false,
      err: aiErr(
        'unknown-policy',
        `没有名为「${key}」的政策。`,
        '从下方 candidates 选一个作为 policy_key；全部政策见 query_table(topic="gov")。',
        {
          candidates: all.slice(0, 8).map((entry) => ({
            id: entry.key,
            name: entry.name,
            kind: 'policy',
            detail: `现为 ${entry.value}${entry.unit}`,
          })),
        },
      ),
    };
  if (policy.changedBy === 'fixed')
    return {
      ok: false,
      err: aiErr('policy-fixed', `「${policy.name}」是固定规则，不能改。`, '换一项可以改的政策。'),
    };
  const read = policy.set(text);
  if ('expected' in read)
    return {
      ok: false,
      err: aiErr(
        'invalid-policy-value',
        `「${policy.name}」不能设为「${text}」。`,
        `policy_value 应为：${read.expected}（现为 ${policy.value}${policy.unit}）。`,
      ),
    };
  const to = `${policy.said?.(text) ?? text}${policy.unit}`;
  return { ok: true, policy, action: read.value, to };
}
