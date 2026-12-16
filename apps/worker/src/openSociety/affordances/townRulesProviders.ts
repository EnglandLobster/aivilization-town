/**
 * `town-rules-v1` generic 政务 menu provider: lists the definition's rule entries with their
 * current values, and where the actor (mayor for `mayor` rules, any resident for `referendum`
 * rules) may change one, offers a handle that calls `governance.act` or `governance.propose` with
 * one generic `set-town-rule` action carrying the complete values map. No per-rule action or
 * menu entry is written: adding a rule entry to the definition is enough.
 */
import { publicParameterRevision } from '@aivilization/governance';
import type { LeisureRuleTerms } from '@aivilization/society';
import {
  leisureRulesOf,
  readLeisureState,
  standingTownRuleTerms,
  townRuleValues,
  type TownRuleEntry,
  type TownRuleSetTerms,
  type TownRuleValue,
  type TownRulesTerms,
} from '@aivilization/world';
import { holdsOffice } from '../property/context';
import { yuanText } from '../units/humanUnits';
import type { Affordance, AffordanceContext, AffordanceProvider } from './affordances';

const ruleValueText = (entry: TownRuleEntry, value: TownRuleValue): string => {
  if (entry.kind === 'cents' && typeof value === 'number') return yuanText(value);
  if (Array.isArray(value)) return `[${value.join(entry.kind === 'text-list' ? ',' : '、')}]`;
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (typeof value === 'object' && value !== null) return JSON.stringify(value);
  return String(value);
};

const stakeRuleText = (rule: LeisureRuleTerms | undefined): string => {
  if (rule === undefined) return '镇上没有特别规定';
  if (rule.mode === 'banned') return '现行：禁止带输赢的牌局';
  if (rule.mode === 'capped')
    return `现行：带输赢牌局每人每局最多输 ${yuanText(rule.maxStakeCents)}`;
  return '现行：带输赢牌局不限额';
};

function parseRuleText(entry: TownRuleEntry, text: string | undefined): TownRuleValue | undefined {
  const raw = (text ?? '').trim();
  if (entry.kind === 'text') return raw === '' ? undefined : raw;
  const parts = raw
    .split(/[\s,，、]+/u)
    .map((part) => part.trim())
    .filter(Boolean);
  if (entry.kind === 'integer-list') {
    if (parts.length === 0) return undefined;
    const values = parts.map(Number);
    return values.every((value) => Number.isSafeInteger(value)) ? values : undefined;
  }
  if (entry.kind === 'text-list') return parts.length === 0 ? undefined : parts;
  return undefined;
}

function ruleLines(c: AffordanceContext, rules: TownRulesTerms): string[] {
  const values = townRuleValues(rules, c.state.world);
  return [
    `镇规条目（${rules.rules.length} 条，现行值）：${rules.rules
      .map(
        (rule) =>
          `${rule.key}「${rule.label}」=${ruleValueText(rule, values[rule.key]!)}（${rule.changeBy === 'mayor' ? '镇长可直接改' : rule.changeBy === 'referendum' ? '须全镇表决' : '固定'}）`,
      )
      .join('；')}`,
  ];
}

/** 政务 status block lines: current town rules and who may change them. */
export function townRuleLines(c: AffordanceContext): string[] {
  const rules = c.manifest.townDefinition?.gen2?.townRules;
  if (rules === undefined) return [];
  return ruleLines(c, rules);
}

function withValue(
  rules: TownRulesTerms,
  c: AffordanceContext,
  key: string,
  value: TownRuleValue,
): TownRuleSetTerms {
  const terms = standingTownRuleTerms(rules, c.state.world);
  return { ...terms, values: { ...terms.values, [key]: value } };
}

export const townRulesProvider: AffordanceProvider = {
  id: 'town-rules',
  apps: {
    政务: (c) => {
      const rules = c.manifest.townDefinition?.gen2?.townRules;
      const authority = c.state.world.publicGovernance?.authority;
      if (rules === undefined || authority === undefined) return [];
      const w = c.state.world;
      const now = w.clock.now;
      const day = c.policies.calendar?.dayLengthMs ?? 86_400_000;
      const proposalClose = now + Math.min(day, authority.procedure.maximumVotingMs);
      const revision = publicParameterRevision(
        authority.proposals,
        'set-town-rule',
        authority.offices?.acts,
      );
      const isMayor = holdsOffice(w, c.actorId, ['mayor']);
      const mayorCanAct =
        isMayor &&
        (authority.offices?.offices
          .find((office) => office.id === 'mayor')
          ?.actions.includes('set-town-rule') ??
          false);
      const values = townRuleValues(rules, w);
      const out: Affordance[] = [];
      const makeCall = (
        key: string,
        value: TownRuleValue,
        text: string,
        viaPropose: boolean,
        newId: string,
      ) => {
        const terms = withValue(rules, c, key, value);
        if (viaPropose)
          return {
            name: 'governance.propose',
            arguments: {
              id: newId,
              text,
              action: {
                kind: 'set-town-rule',
                expectedRevision: revision,
                terms,
              },
              closesAt: proposalClose,
              expectedProcedureRevision: authority.procedureRevision,
            },
          };
        return {
          name: 'governance.act',
          arguments: {
            office: 'mayor',
            action: { kind: 'set-town-rule', expectedRevision: revision, terms },
            text,
          },
        };
      };
      for (const rule of rules.rules) {
        const viaPropose = rule.changeBy === 'referendum';
        const canChange = rule.changeBy === 'fixed' ? false : viaPropose ? true : mayorCanAct;
        if (!canChange) continue;
        if (rule.key === 'leisure.stakes' && rule.kind === 'record') {
          if (readLeisureState(w) === undefined) continue;
          const stakes = leisureRulesOf(w);
          const stakeText = stakeRuleText(stakes);
          if (stakes?.mode !== 'banned')
            out.push({
              identity: ['leisure-ban'],
              snapshot: [stakes?.mode ?? 'allowed', revision],
              label: `镇长规定禁止带输赢的牌局（禁赌；${stakeText}）`,
              call: ({ newId, text }) =>
                makeCall(
                  'leisure.stakes',
                  { mode: 'banned', maxStakeCents: 0 },
                  text ?? '镇长规定禁止带输赢的牌局',
                  viaPropose,
                  newId,
                ),
            });
          if (stakes?.mode !== 'capped' || (stakes?.maxStakeCents ?? 0) > 0)
            out.push({
              identity: ['leisure-cap'],
              snapshot: [stakes?.mode ?? 'allowed', stakes?.maxStakeCents ?? 0, revision],
              label: `镇长限制牌局每人每局最多输：amount=上限（元；${stakeText}）`,
              needs: 'amount',
              call: ({ newId, amountCents, text }) =>
                makeCall(
                  'leisure.stakes',
                  { mode: 'capped', maxStakeCents: amountCents },
                  text ?? `镇长规定牌局每人每局最多输 ${yuanText(amountCents)}`,
                  viaPropose,
                  newId,
                ),
            });
          if (stakes?.mode !== 'allowed')
            out.push({
              identity: ['leisure-allow'],
              snapshot: [stakes?.mode ?? 'allowed', revision],
              label: `镇长放开牌局（不限额；${stakeText}）`,
              call: ({ newId, text }) =>
                makeCall(
                  'leisure.stakes',
                  { mode: 'allowed', maxStakeCents: 0 },
                  text ?? '镇长放开牌局',
                  viaPropose,
                  newId,
                ),
            });
          continue;
        }
        if (rule.kind === 'record') continue;
        const current = values[rule.key]!;
        const currentText = ruleValueText(rule, current);
        const who = viaPropose ? '发起全镇表决提案' : '以镇长身份设定镇规';
        const base = `镇规 ${rule.key}「${rule.label}」（现行 ${currentText}）：${who}`;
        if (rule.kind === 'boolean') {
          const next = !current;
          out.push({
            identity: ['town-rule', rule.key, String(next)],
            snapshot: [revision, String(current)],
            label: `${base}为「${ruleValueText(rule, next)}」`,
            call: ({ newId, text }) =>
              makeCall(
                rule.key,
                next,
                text ?? `${who} ${rule.key} 为 ${ruleValueText(rule, next)}`,
                viaPropose,
                newId,
              ),
          });
        } else if (rule.kind === 'enum') {
          for (const option of rule.bounds?.options ?? []) {
            if (option === current) continue;
            out.push({
              identity: ['town-rule', rule.key, option],
              snapshot: [revision, String(current)],
              label: `${base}为「${option}」`,
              call: ({ newId, text }) =>
                makeCall(
                  rule.key,
                  option,
                  text ?? `${who} ${rule.key} 为 ${option}`,
                  viaPropose,
                  newId,
                ),
            });
          }
        } else if (rule.kind === 'cents') {
          out.push({
            identity: ['town-rule', rule.key],
            snapshot: [revision, current],
            label: `${base}：amount=新金额（元，现行 ${currentText}）`,
            needs: 'amount',
            call: ({ newId, amountCents, text }) =>
              makeCall(
                rule.key,
                amountCents,
                text ?? `${who} ${rule.key} 为 ${yuanText(amountCents)}`,
                viaPropose,
                newId,
              ),
          });
        } else if (rule.kind === 'integer') {
          out.push({
            identity: ['town-rule', rule.key],
            snapshot: [revision, current],
            label: `${base}：quantity=新整数（现行 ${currentText}；范围 ${rule.bounds?.min ?? '-∞'}–${rule.bounds?.max ?? '+∞'}）`,
            needs: 'quantity',
            call: ({ newId, quantity, text }) =>
              makeCall(
                rule.key,
                Math.round(quantity),
                text ?? `${who} ${rule.key} 为 ${Math.round(quantity)}`,
                viaPropose,
                newId,
              ),
          });
        } else if (rule.kind === 'text') {
          out.push({
            identity: ['town-rule', rule.key],
            snapshot: [revision, current],
            label: `${base}：text=新文字（现行 ${currentText}）`,
            asks: ['text'],
            call: ({ newId, text }) => {
              const parsed = parseRuleText(rule, text);
              return makeCall(
                rule.key,
                parsed ?? String(current),
                text ?? `${who} ${rule.key}`,
                viaPropose,
                newId,
              );
            },
          });
        } else {
          const example = rule.kind === 'integer-list' ? '1,4,7' : 'county-market';
          out.push({
            identity: ['town-rule', rule.key],
            snapshot: [revision, current],
            label: `${base}：text=新列表（逗号分隔，如 ${example}；现行 ${currentText}）`,
            asks: ['text'],
            call: ({ newId, text }) => {
              const parsed = parseRuleText(rule, text);
              return makeCall(
                rule.key,
                parsed ?? current,
                text ?? `${who} ${rule.key}`,
                viaPropose,
                newId,
              );
            },
          });
        }
      }
      return out;
    },
  },
};
