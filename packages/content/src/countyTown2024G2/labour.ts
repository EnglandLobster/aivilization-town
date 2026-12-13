/**
 * county-town-2024-g2 labour times (owner decision 2026-12-13): how long one session of each
 * production-table recipe takes a person, from real labour per unit, not solved from prices.
 *
 * The county v2 table solved each recipe's work time so that the session was exactly unprofitable
 * against the port at a strict audit wage; a recipe whose export price did not cover its inputs got
 * one second (a thousand bricks, a tonne of cement, a metre of cloth in one second), and the others
 * a time no farm, mill or kitchen works at. A g2 town reads people's work at these times instead:
 * output is bounded by hands as well as by stock, and a firm's need for people follows its output.
 *
 * Minutes per session, the session making what the recipe's `outputs` say (make-tofu: 3 kg).
 * Sources (no network access when compiled; figures as recalled from the published tables, rounded,
 * so treat them as calibrated estimates, not citations to re-check digit by digit):
 * - Crops and livestock: 《全国农产品成本收益资料汇编》(国家发展改革委价格司, 2021–2023 editions):
 *   labour days per mu and yield per mu (稻谷 ~4.5 日/亩, ~480 kg; 小麦 ~4 日, ~430 kg; 大豆
 *   ~2.5–3 日, ~130 kg; 露地蔬菜 ~18–20 日, ~3,000 kg); 生猪 ~1.5–3 日/头 at ~120 kg; 蛋鸡 ~30
 *   日 per hundred hens a year at ~18 kg eggs a hen. One labour day = 8 hours.
 * - Processing and manufacturing: small county-plant throughputs and crews (rice/flour mill ~0.5
 *   t/h with two hands; small oil press ~100 kg seed/h with two; tofu workshop ~150 kg/day with
 *   two; slaughter point ~20 pigs/day with three; brick kiln ~2,500 bricks per worker-day; shaft-
 *   kiln cement ~5 t per worker-day; sawmill ~2 m³ per worker-day; garment line ~25 simple pieces,
 *   shoe line ~16 pairs per worker-day), the order of magnitude of 《中国工业统计年鉴》 output per
 *   worker for small enterprises.
 * - Services and trades: common practice for a small shop (a cook ~100 bowls a shift, a haircut
 *   ~25 minutes, an appliance repair about an hour with diagnosis, a room ~30 minutes of
 *   housekeeping a night, a truck of 10 t at 40 km/h for freight).
 */
export const G2_LABOUR_MINUTES: Readonly<Record<string, number>> = {
  'grow-rice': 4.5,
  'grow-wheat': 4.5,
  'grow-vegetables': 3.2,
  'grow-soy': 11,
  'raise-pig': 8,
  'raise-hens': 8,
  'log-timber': 720,
  'dig-sand': 6,
  'dig-clay': 6,
  'generate-electricity': 0.01,
  'mill-rice': 0.3,
  'mill-flour': 0.3,
  'press-oil': 5,
  'make-tofu': 19,
  'slaughter-pig': 1,
  'make-noodles': 3.2,
  'cook-cooked-food': 5,
  'cook-bowl-noodles': 4,
  'cook-table-meal': 180,
  'saw-lumber': 240,
  'fire-bricks': 180,
  'make-cement': 90,
  'make-repair-supplies': 30,
  'make-furniture': 480,
  'spin-cotton': 6,
  'make-clothes': 20,
  'make-shoes': 30,
  'make-detergent': 2.5,
  'forge-hardware': 5,
  'assemble-appliance': 180,
  'repair-appliance': 60,
  'repair-tool': 60,
  'haul-freight': 0.15,
  'brew-tea': 2,
  'pour-wine': 1.5,
  'lodge-night': 30,
  haircut: 25,
  'class-hour': 3,
  'court-hour': 10,
};

/**
 * Goods made to order and consumed where they are made: a meal served at a table, a night's
 * lodging, a haircut, a repair, a lesson, a court hour, a cup at the counter. Nobody ships them
 * 35 km, so the outside market neither buys nor sells them (owner decision 2026-12-13: the g2 port
 * takes only what can be carried; packaged cooked food, 熟食, stays tradable).
 */
export const G2_NOT_TRANSPORTABLE: readonly string[] = [
  '一碗面',
  '一桌菜',
  '修理服务',
  '住宿',
  '理发',
  '球馆时段',
  '职教课时',
  '茶水',
  '酒水',
];

/**
 * Services a resident uses up on the spot. In the county table they had no final use at all: a
 * night's lodging, a haircut, a repair, a lesson or a court hour could only be exported, so once the
 * port stops buying them they need one. Utility per unit in the catalog's scale (daily goods 5 a
 * unit at 30 元; these by their price and how much a body gets out of them).
 */
export const G2_SERVICE_CONSUMPTION: Readonly<Record<string, number>> = {
  住宿: 15,
  理发: 8,
  修理服务: 10,
  球馆时段: 8,
  职教课时: 6,
};

/**
 * Per-good export discounts at the port, where a good's realised margin differs from the
 * catalog's uniform 12% (owner decision 2026-12-13: calibrate the port per good, so recipes run at
 * their real labour times). A small county mill, slaughter point, sand pit or soap workshop sells
 * unbranded bulk output to an outside wholesaler, who pays the ex-works price: the wholesale
 * reference less the wholesaler's cut, the bagging/cold chain and the inspection a branded plant
 * already carries. Calibrated estimates of that gap (flour and rice ex-works prices of small mills
 * run some 15–25% under city wholesale; carcass pork from a county point ~25% under branded
 * cuts; bulk sand at the pit ~30% under delivered; unbranded detergent ~20% under wholesale),
 * chosen inside those ranges so that none of these recipes clears a profit against the port at
 * the audit's wage. Import prices are unchanged: what a resident pays to bring a good in stays
 * the catalog's.
 */
export const G2_PORT_EXPORT_DISCOUNTS: Readonly<Record<string, number>> = {
  面粉: 0.22,
  大米: 0.26,
  猪肉: 0.28,
  砂石: 0.3,
  日化用品: 0.21,
};

/**
 * Recipe inputs the county table got wrong by an order of magnitude. A small diesel generating set
 * burns about 0.25–0.3 litre of diesel per kWh (specific fuel consumption ~210–250 g/kWh; the
 * county table had 0.024, ten times too little, so the town's own power undercut the grid and
 * anything that used much of it ran at a profit against the port).
 */
export const G2_RECIPE_INPUTS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  'generate-electricity': { 柴油: 0.27 },
};
