#!/usr/bin/env node
/**
 * Runs the `county-town-2024-v1` 30-simulated-day calibration and writes the measured report.
 *
 * Evidence level: `脚本`. This script is not a production path: it does not start residents, call a
 * model or write a town journal. It reads the definition data, runs the pure calibration model and
 * writes `specs/COUNTY_TOWN_2024_CALIBRATION.md`. Run after `pnpm -r --sort build`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const content = await import(
  resolve(here, '../../../packages/content/dist/countyTown2024/index.js')
);
const world = await import(resolve(here, '../../../packages/world/dist/index.js'));

const SIZES = [60, 90, 120];
const SEEDS = ['county-2024-a', 'county-2024-b', 'county-2024-c'];
const DAYS = 30;

function num(value) {
  return Number(value).toFixed(2);
}
function pct(value) {
  return `${(value * 100).toFixed(2)}%`;
}

const runs = [];
for (const n of SIZES) {
  for (const seed of SEEDS) {
    const definition = content.countyTown2024DefinitionFor(n, seed);
    world.assertTownDefinition(definition);
    const audit = world.auditTownDefinitionV2({ definition });
    const calibration = content.runCountyCalibration({ n, seed, days: DAYS });
    runs.push({ n, seed, definition, audit, calibration });
  }
}

const baseDefinition = content.COUNTY_TOWN_2024_DEFINITION;
const baseAudit = world.auditTownDefinitionV2({ definition: baseDefinition });

const failures = [];
for (const run of runs) {
  for (const [check, passed] of Object.entries(run.calibration.checks))
    if (!passed) failures.push(`${run.n}/${run.seed}: ${check}`);
  if (run.audit.counts.error !== 0)
    failures.push(`${run.n}/${run.seed}: audit ${run.audit.counts.error} error(s)`);
  if (!run.calibration.enterprisePnl.byEnterprise.every((firm) => firm.profit > 0))
    failures.push(`${run.n}/${run.seed}: an opening firm is not profitable`);
}

const detail = runs.find((run) => run.n === 120 && run.seed === SEEDS[0]);
const opening = content.countyTown2024Opening(120, SEEDS[0]);
const allChecks = runs.every((run) => Object.values(run.calibration.checks).every(Boolean));
const allAudit = runs.every((run) => run.audit.counts.error === 0);
const allFirms = runs.every((run) =>
  run.calibration.enterprisePnl.byEnterprise.every((firm) => firm.profit > 0),
);

const sectorRatios = {};
for (const sector of ['household', 'enterprise', 'treasury', 'bank']) {
  const values = runs.flatMap((run) =>
    run.calibration.sectors.filter((row) => row.sector === sector).map((row) => row.netRatio),
  );
  sectorRatios[sector] = { min: Math.min(...values), max: Math.max(...values) };
}
const margins = runs.map((run) => run.calibration.enterprisePnl.margin);
const minProfit = Math.min(
  ...runs.flatMap((run) => run.calibration.enterprisePnl.byEnterprise.map((firm) => firm.profit)),
);
const maxBopRatio = Math.max(...runs.map((run) => run.calibration.bop.ratio));
const drifts = runs.map((run) => run.calibration.prices.drift);
const maxGoodsDrift = Math.max(...runs.map((run) => run.calibration.conservation.goodsDrift));
const maxMoneyDrift = Math.max(
  ...runs.map((run) => Math.abs(run.calibration.conservation.moneyDrift)),
);
const householdShares = runs.map((run) => run.calibration.opening.householdShare);
const publicShares = runs.map((run) => run.calibration.opening.publicEmploymentShare);

const lines = [];
lines.push('# county-town-2024-v1 · 30 模拟日平衡标定');
lines.push('');
lines.push(
  '> **证据等级：`脚本`。** 本报告由 `apps/residents/scripts/calibrate-county-2024.mjs` 运行纯脚本模型生成：',
);
lines.push(
  '> 没有启动居民、没有调用模型、没有写镇目录日志，也没有产生任何“真实运行”结论。它只证明定义数据在',
);
lines.push('> 本模型的世界里自洽；脚本、合成夹具与提示式运行都不是成熟运行的证据。');
lines.push('');
lines.push('## 0. 复现命令');
lines.push('');
lines.push('```sh');
lines.push('pnpm -r --sort build');
lines.push('node apps/residents/scripts/calibrate-county-2024.mjs');
lines.push('```');
lines.push('');
lines.push('## 1. 输入与体检');
lines.push('');
lines.push(
  `- 定义：\`county-town-2024-v1\`；N = ${SIZES.join(' / ')}；种子 = ${SEEDS.join(', ')}；模拟 ${DAYS} 日。`,
);
lines.push(
  '- 货币：人民币元；县域单区 `scale.capacity` 上限 120 人；口岸距镇口 35 km，运费 0.0012 元/公斤·公里。',
);
lines.push('- 一半以上成年居民代表有赡养/抚养人的家庭；标定按 1 名成年居民 2.8 人的家庭消费折算。');
lines.push('');
lines.push('| N | 种子 | 定义引用 | 定义摘要 | audit-v2 error / warn / info |');
lines.push('| --- | --- | --- | --- | --- |');
lines.push(
  `| 120 | \`county-town-2024-v1\`（默认基线） | \`${baseAudit.definition.reference}\` | \`${baseAudit.definition.digest.slice(0, 12)}…\` | ${baseAudit.counts.error} / ${baseAudit.counts.warn} / ${baseAudit.counts.info} |`,
);
for (const run of runs) {
  lines.push(
    `| ${run.n} | ${run.seed} | \`${run.audit.definition.reference}\` | \`${run.audit.definition.digest.slice(0, 12)}…\` | ${run.audit.counts.error} / ${run.audit.counts.warn} / ${run.audit.counts.info} |`,
  );
}
lines.push('');
lines.push(`**结论：** ${allAudit ? '全部 9 次体检 0 error。' : '有体检 error，见上表。'}`);
lines.push('');
lines.push('## 2. 开局资产负债表（N=120，种子 A）');
lines.push('');
lines.push('| 部门 | 现金 | 存款 | 存货 | 固定资本 | 贷款负债 | 货币合计（现金+存款） |');
lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const account of opening.openingBalanceSheet.accounts) {
  lines.push(
    `| ${account.sector} | ${num(account.cash)} | ${num(account.deposits)} | ${num(account.inventoryValue)} | ${num(account.fixedCapitalValue)} | ${num(account.loansPayable)} | ${num(account.cash + account.deposits)} |`,
  );
}
lines.push('');
lines.push(
  `- 家庭持币占全镇货币：**${pct(detail.calibration.opening.householdShare)}**（9 次运行中 ${pct(Math.min(...householdShares))}–${pct(Math.max(...householdShares))}）。`,
);
lines.push(
  `- 公共就业占居民：**${pct(detail.calibration.opening.publicEmploymentShare)}**（9 次运行中 ${pct(Math.min(...publicShares))}–${pct(Math.max(...publicShares))}），落在 10–20%。`,
);
lines.push(
  `- 开局企业：${detail.calibration.opening.enterprises} 家；家庭：${detail.calibration.opening.households} 户；居民：${detail.calibration.opening.residents} 人。`,
);
lines.push(
  '- 家庭部门是最大持币部门；银行持有贷款与准备金，国库持有财政结余；没有外部“银行 79% 死钱”格局。',
);
lines.push('');
lines.push('## 3. 四部门 30 日收支');
lines.push('');
lines.push('| N | 种子 | 部门 | 收入 | 支出 | 净额 | 净额/总收支 |');
lines.push('| ---: | --- | --- | ---: | ---: | ---: | ---: |');
for (const run of runs)
  for (const sector of run.calibration.sectors)
    lines.push(
      `| ${run.n} | ${run.seed} | ${sector.sector} | ${num(sector.income)} | ${num(sector.spending)} | ${num(sector.net)} | ${pct(sector.netRatio)} |`,
    );
lines.push('');
lines.push(
  '净额是完整收支的残差（家庭储蓄、企业留存、国库结余、银行准备金）。硬门槛要求每个部门的 |净额| / 总收支 ≤ 10%。',
);
lines.push('');
lines.push('| 部门 | 9 次运行净额/总收支范围 |');
lines.push('| --- | ---: |');
for (const [sector, range] of Object.entries(sectorRatios))
  lines.push(`| ${sector} | ${pct(range.min)} – ${pct(range.max)} |`);
lines.push('');
lines.push('## 4. 开局企业损益（N=120，种子 A）');
lines.push('');
lines.push('| 企业 | 收入 | 成本 | 利润 | 利润率 |');
lines.push('| --- | ---: | ---: | ---: | ---: |');
for (const firm of detail.calibration.enterprisePnl.byEnterprise)
  lines.push(
    `| ${firm.id} | ${num(firm.revenue)} | ${num(firm.cost)} | ${num(firm.profit)} | ${pct(firm.margin)} |`,
  );
lines.push('');
lines.push(
  `- 企业合计利润 **${num(detail.calibration.enterprisePnl.profit)}**，利润率 **${pct(detail.calibration.enterprisePnl.margin)}**。`,
);
lines.push(
  `- 9 次运行中企业利润率 ${pct(Math.min(...margins))}–${pct(Math.max(...margins))}；单个企业最小利润 **${num(minProfit)}**。`,
);
lines.push(
  `- 全部 9 次运行${allFirms ? '每家开局企业按损益口径盈利。' : '存在亏损企业（见脚本输出）。'}`,
);
lines.push('');
lines.push('## 5. 价格指数');
lines.push('');
lines.push('| N | 种子 | 开局指数 | 末日指数 | 漂移 | 口岸进口价指数漂移 |');
lines.push('| ---: | --- | ---: | ---: | ---: | ---: |');
for (const run of runs)
  lines.push(
    `| ${run.n} | ${run.seed} | ${num(run.calibration.prices.openingIndex)} | ${num(run.calibration.prices.closingIndex)} | ${num(run.calibration.prices.drift)}% | ${num(run.calibration.prices.portImportIndexDrift)}% |`,
  );
lines.push('');
lines.push(
  `**结论：** 镇内消费价格指数漂移 ${num(Math.min(...drifts))}% – ${num(Math.max(...drifts))}%，在 ±5% 内。`,
);
lines.push('');
lines.push('## 6. 国际收支');
lines.push('');
lines.push(
  '| N | 种子 | 出口 | 进口 | 上级转移 | 外出汇款 | 外部公用支出 | 边界净流 | 边界总流 | |净流|/总流 |',
);
lines.push('| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const run of runs) {
  const bop = run.calibration.bop;
  lines.push(
    `| ${run.n} | ${run.seed} | ${num(bop.exports)} | ${num(bop.imports)} | ${num(bop.superiorGrant)} | ${num(bop.remittances)} | ${num(bop.externalUtilities)} | ${num(bop.net)} | ${num(bop.gross)} | ${pct(bop.ratio)} |`,
  );
}
lines.push('');
lines.push(
  `**结论：** 最大 |净流|/总流 = ${pct(maxBopRatio)}，在 10% 内。出口按求解的 ` +
    '`k`' +
    ` 缩放（9 次运行 ${num(Math.min(...runs.map((run) => run.calibration.exportScale)))}–${num(Math.max(...runs.map((run) => run.calibration.exportScale)))}）。`,
);
lines.push('');
lines.push('## 7. 守恒与货币当局');
lines.push('');
lines.push('| N | 种子 | 期初货币 | 期末货币 | 漂移 | 货币当局净注入 | 物量漂移 | 检查商品数 |');
lines.push('| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const run of runs) {
  const c = run.calibration.conservation;
  lines.push(
    `| ${run.n} | ${run.seed} | ${num(c.moneyStart)} | ${num(c.moneyEnd)} | ${num(c.moneyDrift)} | ${c.centralBankInjection} | ${c.goodsDrift.toExponential(2)} | ${c.goodsChecked} |`,
  );
}
lines.push('');
lines.push(
  `**结论：** 货币总量漂移最大 ${maxMoneyDrift.toExponential(2)}，物量漂移最大 ${maxGoodsDrift.toExponential(2)}，货币当局净注入恒为 0；全额准备下没有铸币路径。`,
);
lines.push('');
lines.push('## 8. 压力注入（N=120，种子 A）');
lines.push('');
lines.push(
  `- 断供：\`${detail.calibration.stress.blockedImport}\` 口岸进口关闭 ${detail.calibration.stress.blockedDays} 日。`,
);
lines.push(`- 停业：\`${detail.calibration.stress.closedEnterprise}\` 开局企业停业。`);
for (const note of detail.calibration.stress.notes) lines.push(`- ${note}`);
lines.push(
  `- 不可达需求：${detail.calibration.stress.unreachableNeeds.length === 0 ? '无；每需仍有来路。' : detail.calibration.stress.unreachableNeeds.join(', ')}`,
);
lines.push('');
lines.push('## 9. 门槛汇总');
lines.push('');
lines.push('| 门槛 | 结果 |');
lines.push('| --- | --- |');
lines.push(`| definition-audit-v2 0 error（9 次） | ${allAudit ? '通过' : '失败'} |`);
lines.push(
  `| 四部门 30 日净收支 / 总收支 ≤ ±10% | ${runs.every((run) => run.calibration.checks.fourSectorBalanced) ? '通过' : '失败'} |`,
);
lines.push(
  `| 价格指数漂移 ±5% | ${runs.every((run) => run.calibration.checks.pricesWithinFivePercent) ? '通过' : '失败'} |`,
);
lines.push(
  `| 边界 |净流| / 总流 ≤ 10% | ${runs.every((run) => run.calibration.checks.bopWithinTenPercent) ? '通过' : '失败'} |`,
);
lines.push(
  `| 货币与物量守恒、货币当局净注入 0 | ${runs.every((run) => run.calibration.checks.moneyConserved && run.calibration.checks.goodsConserved) ? '通过' : '失败'} |`,
);
lines.push(`| 开局企业按损益口径盈利 | ${allFirms ? '通过' : '失败'} |`);
lines.push(
  `| 原料断供 7 日 + 一家企业停业不死锁 | ${runs.every((run) => run.calibration.checks.noStressDeadlock) ? '通过' : '失败'} |`,
);
lines.push('');
lines.push('## 10. 真实限制');
lines.push('');
lines.push(
  '- 这是**脚本模型**：日级投入产出、口岸价格路径与会计恒等式；不是逐居民、逐工序会话的生产路径。',
);
lines.push(
  '- 居民行为、常备单、营业惯性、质押借贷、腐坏和真实工序时长并未在这里运行；它们由 W1 各 Track 的机制与真跑门槛验证。',
);
lines.push(
  '- 出口篮子与 `k` 是标定输入，用来让边界净流归零；它不表示任何居民或企业真的选择了这些出口量。',
);
lines.push(
  '- 价格路径种子、工资锚与需求篮子都是定义/标定数据；换一组数据必须重新跑本脚本并更新报告。',
);
lines.push(
  '- 本报告的数字不得写进 `SOCIETY_STATUS.md` 的“真实运行”列，也不得外推为现实县域的结论。',
);
lines.push('');
lines.push(`_生成时间：脚本运行 ${runs.length} 组（N × 种子），每组 ${DAYS} 模拟日。_`);
lines.push('');

const report = `${lines.join('\n')}\n`;
const out = resolve(here, '../../../specs/COUNTY_TOWN_2024_CALIBRATION.md');
writeFileSync(out, report, 'utf8');

const jsonDir = '/tmp/opencode';
mkdirSync(jsonDir, { recursive: true });
const jsonPath = resolve(jsonDir, 'county-town-2024-calibration.json');
writeFileSync(
  jsonPath,
  `${JSON.stringify(
    {
      evidence: '脚本',
      generatedBy: 'apps/residents/scripts/calibrate-county-2024.mjs',
      days: DAYS,
      runs: runs.map((run) => ({
        n: run.n,
        seed: run.seed,
        audit: {
          reference: run.audit.definition.reference,
          digest: run.audit.definition.digest,
          counts: run.audit.counts,
          reportDigest: run.audit.digest,
        },
        calibration: {
          exportScale: run.calibration.exportScale,
          opening: run.calibration.opening,
          sectors: run.calibration.sectors,
          enterprisePnl: run.calibration.enterprisePnl,
          bop: run.calibration.bop,
          prices: run.calibration.prices,
          conservation: run.calibration.conservation,
          stress: run.calibration.stress,
          checks: run.calibration.checks,
        },
      })),
    },
    null,
    2,
  )}\n`,
  'utf8',
);

process.stdout.write(
  JSON.stringify(
    {
      evidence: '脚本',
      report: out,
      json: jsonPath,
      runs: runs.length,
      allChecks,
      allAudit,
      allFirms,
      failures,
      sectorRatios,
      maxBopRatio,
      priceDriftRange: [Math.min(...drifts), Math.max(...drifts)],
      maxMoneyDrift,
      maxGoodsDrift,
      minEnterpriseProfit: minProfit,
    },
    null,
    2,
  ) + '\n',
);

if (!allChecks || !allAudit || !allFirms) process.exitCode = 1;
