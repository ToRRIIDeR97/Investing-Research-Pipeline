// The Chinese terms the CNINFO reader understands. A term that isn't here is left out, never translated by guess.
import type { KpiUnit } from "@/lib/research/history/kpi-tables";

/** What a unit measures. A measure only takes a unit of its own kind. */
export type Dimension = "units" | "tonnes" | "heads" | "kWh" | "kW" | "cubic metres" | "barrels" | "cubic feet" | "square metres" | "people" | "times" | "tonne-km" | "passenger-km" | "seat-km" | "wafers" | "ounces" | "money" | "scale";
export type Unit = { dimension: Dimension; scale: number };

const UNIT_WORDS: [Dimension, Record<string, number>][] = [
  ["units", { 辆: 1, 万辆: 1e4, 台: 1, 万台: 1e4, "台/套": 1, "万台/套": 1e4, "台(套)": 1, 套: 1, 万套: 1e4, 艘: 1, 架: 1, 家: 1, 个: 1, 座: 1, 只: 1, 万只: 1e4, 亿只: 1e8 }],
  ["tonnes", { 吨: 1, 千吨: 1e3, 万吨: 1e4, 百万吨: 1e6, 亿吨: 1e8, 公斤: 1e-3, 千克: 1e-3 }],
  ["heads", { 头: 1, 万头: 1e4 }],
  ["kWh", { 千瓦时: 1, 万千瓦时: 1e4, 亿千瓦时: 1e8, 十亿千瓦时: 1e9, 兆瓦时: 1e3, MWh: 1e3, 吉瓦时: 1e6, GWh: 1e6 }],
  ["kW", { 千瓦: 1, 万千瓦: 1e4, 兆瓦: 1e3, MW: 1e3, 吉瓦: 1e6, GW: 1e6 }],
  ["cubic metres", { 立方米: 1, 万立方米: 1e4, 百万立方米: 1e6, 亿立方米: 1e8, 十亿立方米: 1e9 }],
  ["barrels", { 桶: 1, 万桶: 1e4, 百万桶: 1e6 }],
  ["cubic feet", { 亿立方英尺: 1e8, 十亿立方英尺: 1e9 }],
  ["square metres", { 平方米: 1, 万平方米: 1e4 }],
  ["people", { 户: 1, 万户: 1e4, 百万户: 1e6, 亿户: 1e8, 人: 1, 万人: 1e4, 百万人: 1e6, 亿人: 1e8, 名: 1 }],
  ["times", { 人次: 1, 万人次: 1e4, 百万人次: 1e6, 亿人次: 1e8, 架次: 1, 万架次: 1e4 }],
  ["tonne-km", { 吨公里: 1, 百万吨公里: 1e6, 亿吨公里: 1e8, 十亿吨公里: 1e9 }],
  ["passenger-km", { 客公里: 1, 百万客公里: 1e6, 亿客公里: 1e8, 人公里: 1, 百万人公里: 1e6 }],
  ["seat-km", { 座公里: 1, 百万座公里: 1e6, 亿座公里: 1e8 }],
  ["wafers", { 片: 1, 千片: 1e3, 万片: 1e4 }],
  ["ounces", { 盎司: 1, 万盎司: 1e4 }],
  ["money", { 元: 1, 人民币元: 1, 千元: 1e3, 人民币千元: 1e3, 万元: 1e4, 人民币万元: 1e4, 百万元: 1e6, 人民币百万元: 1e6, 亿元: 1e8, 人民币亿元: 1e8 }],
  // A bare multiplier, as in "可用座位公里（百万）".
  ["scale", { 千: 1e3, 万: 1e4, 百万: 1e6, 亿: 1e8 }],
];
const UNITS = new Map<string, Unit>(UNIT_WORDS.flatMap(([dimension, words]) => Object.entries(words).map(([word, scale]) => [word, { dimension, scale }] as const)));
export const unitOf = (text: string): Unit | null => UNITS.get(text) ?? null;

export type Measure = {
  en: string;
  group: string;
  unit: KpiUnit;
  /** A figure on a day, or a total or average over a period. */
  kind: "stock" | "flow";
  /** The units it may be stated in. None for a percentage. */
  takes?: Dimension[];
  /** Only for the company's own kind of business: a bank's ratios in an insurer's report belong to its bank. */
  only?: "bank" | "insurer";
  /** An insurance group states this for each of its insurers, so no one figure is the company's. */
  notGroup?: true;
  /** A percentage that can be above 100. */
  above100?: true;
};

const BANKING = "Banking and credit", CUSTOMERS = "Customers and users", ACTIVITY = "Volumes and activity", STORES = "Stores and locations", OUTPUT = "Production and capacity", PROPERTY = "Property", PRICING = "Sales growth and pricing";
const measures: [string, Measure][] = [];
const add = (terms: string, measure: Measure) => measures.push(...terms.split("|").map((t) => [t, measure] as [string, Measure]));
const ratio = (terms: string, en: string, group: string, kind: Measure["kind"], more: Partial<Measure> = {}) => add(terms, { en, group, unit: "percent", kind, ...more });
const count = (terms: string, en: string, group: string, kind: Measure["kind"], takes: Dimension[], more: Partial<Measure> = {}) => add(terms, { en, group, unit: "count", kind, takes, ...more });
const amount = (terms: string, en: string, group: string, kind: Measure["kind"], takes: Dimension[], more: Partial<Measure> = {}) => add(terms, { en, group, unit: "number", kind, takes, ...more });
const money = (terms: string, en: string, group: string, kind: Measure["kind"], more: Partial<Measure> = {}) => add(terms, { en, group, unit: "money", kind, takes: ["money"], ...more });
const price = (terms: string, en: string, group: string) => add(terms, { en, group, unit: "perUnit", kind: "flow", takes: ["money"] });

ratio("净利息收益率|净息差", "Net interest margin", BANKING, "flow", { only: "bank" });
ratio("净利差", "Net interest spread", BANKING, "flow", { only: "bank" });
ratio("不良贷款率", "Non-performing loan ratio", BANKING, "stock", { only: "bank" });
ratio("拨备覆盖率", "Provision coverage ratio", BANKING, "stock", { only: "bank", above100: true });
ratio("贷款拨备率|拨贷比", "Loan provision ratio", BANKING, "stock", { only: "bank" });
ratio("核心一级资本充足率", "Core tier 1 capital adequacy ratio", BANKING, "stock", { only: "bank" });
ratio("一级资本充足率", "Tier 1 capital adequacy ratio", BANKING, "stock", { only: "bank" });
ratio("资本充足率", "Capital adequacy ratio", BANKING, "stock", { only: "bank" });
ratio("杠杆率", "Leverage ratio", BANKING, "stock", { only: "bank" });
ratio("流动性覆盖率", "Liquidity coverage ratio", BANKING, "stock", { only: "bank", above100: true });
ratio("净稳定资金比例", "Net stable funding ratio", BANKING, "stock", { only: "bank", above100: true });
ratio("逾期贷款率", "Overdue loan ratio", BANKING, "stock", { only: "bank" });
ratio("成本收入比", "Cost-to-income ratio", BANKING, "flow", { only: "bank" });
money("不良贷款余额", "Non-performing loans", BANKING, "stock", { only: "bank" });
count("零售客户数|零售客户总数|个人客户数|个人客户总数", "Retail customers", CUSTOMERS, "stock", ["people"]);

money("新业务价值", "Value of new business", BANKING, "flow", { only: "insurer" });
money("内含价值", "Embedded value", BANKING, "stock", { only: "insurer", notGroup: true });
ratio("综合成本率", "Combined ratio", BANKING, "flow", { only: "insurer", above100: true });
ratio("退保率", "Surrender rate", BANKING, "flow", { only: "insurer" });
ratio("综合偿付能力充足率", "Comprehensive solvency adequacy ratio", BANKING, "stock", { only: "insurer", notGroup: true, above100: true });
ratio("核心偿付能力充足率", "Core solvency adequacy ratio", BANKING, "stock", { only: "insurer", notGroup: true, above100: true });

count("移动客户数|移动用户数|移动电话用户数|移动客户总数", "Mobile subscribers", CUSTOMERS, "stock", ["people"]);
count("5G网络客户数|5G网络用户数", "5G network subscribers", CUSTOMERS, "stock", ["people"]);
count("移动用户净增数|移动客户净增数", "Mobile subscribers added", CUSTOMERS, "flow", ["people"]);
count("有线宽带用户数|有线宽带客户总数|宽带客户总数|固网宽带用户数", "Wireline broadband subscribers", CUSTOMERS, "stock", ["people"]);
count("固定电话用户数", "Fixed-line subscribers", CUSTOMERS, "stock", ["people"]);
count("物联网卡客户数|物联网终端连接数", "IoT connections", CUSTOMERS, "stock", ["people", "units", "scale"]);
price("移动ARPU|移动用户ARPU|移动用户ARPU值", "Mobile ARPU (per user per month)", PRICING);
price("家庭客户综合ARPU|宽带综合ARPU", "Household broadband ARPU (per user per month)", PRICING);

count("可用座位公里|可利用座位公里|可用座公里", "Available seat kilometres", ACTIVITY, "flow", ["scale", "seat-km"]);
count("收入客公里|旅客周转量", "Revenue passenger kilometres", ACTIVITY, "flow", ["scale", "passenger-km"]);
count("可用吨公里", "Available tonne kilometres", ACTIVITY, "flow", ["scale", "tonne-km"]);
count("可用货运吨公里|可用货邮吨公里", "Available freight tonne kilometres", ACTIVITY, "flow", ["scale", "tonne-km"]);
count("收入吨公里|运输总周转量", "Revenue tonne kilometres", ACTIVITY, "flow", ["scale", "tonne-km"]);
count("旅客运输量|载运旅客人次|载运旅客人数|运输旅客人次|旅客人数", "Passengers carried", ACTIVITY, "flow", ["people", "times", "scale"]);
ratio("客座率|客座利用率", "Passenger load factor", ACTIVITY, "flow");
ratio("总体载运率|综合载运率", "Overall load factor", ACTIVITY, "flow");
count("飞机起降架次|飞机起降量|航班起降架次|起降架次", "Aircraft movements", ACTIVITY, "flow", ["times", "scale"]);
count("旅客吞吐量", "Passenger throughput", ACTIVITY, "flow", ["people", "times", "scale"]);
amount("货邮吞吐量", "Cargo and mail throughput", ACTIVITY, "flow", ["tonnes"]);

amount("发电量|总发电量", "Power generated (kWh)", OUTPUT, "flow", ["kWh"]);
amount("上网电量|总上网电量", "Power delivered to the grid (kWh)", OUTPUT, "flow", ["kWh"]);
amount("售电量|总售电量", "Power sold (kWh)", OUTPUT, "flow", ["kWh"]);
amount("装机容量|总装机容量|控股装机容量|发电装机容量", "Installed capacity (kW)", OUTPUT, "stock", ["kW"]);
ratio("产能利用率", "Capacity utilisation", OUTPUT, "flow");
amount("油气当量产量|油气当量总产量", "Oil and gas production (barrels of oil equivalent)", OUTPUT, "flow", ["barrels"]);
amount("风光发电量", "Wind and solar power generated (kWh)", OUTPUT, "flow", ["kWh"]);
amount("原油证实储量", "Proved crude oil reserves (barrels)", OUTPUT, "stock", ["barrels"]);
amount("天然气证实储量", "Proved natural gas reserves (cubic feet)", OUTPUT, "stock", ["cubic feet"]);
amount("原油加工量", "Crude oil processed (tonnes)", OUTPUT, "flow", ["tonnes"]);
amount("自有铁路运输周转量", "Own railway transport (tonne kilometres)", ACTIVITY, "flow", ["tonne-km"]);
amount("成品油总经销量", "Refined oil products sold (tonnes)", ACTIVITY, "flow", ["tonnes"]);
count("生猪出栏量|出栏生猪|生猪出栏", "Hogs sold", ACTIVITY, "flow", ["heads"]);

count("门店数量|门店总数|门店数|期末门店数量", "Stores", STORES, "stock", ["units"]);
count("加油站总数|加油站总数量|加油站数量", "Service stations", STORES, "stock", ["units"]);

amount("签约销售面积|合同销售面积|销售签约面积", "Contracted sales area (square metres)", PROPERTY, "flow", ["square metres"]);
money("签约销售金额|合同销售金额|销售签约金额", "Contracted sales value", PROPERTY, "flow");
amount("新开工面积", "Floor area started (square metres)", PROPERTY, "flow", ["square metres"]);
amount("竣工面积", "Floor area completed (square metres)", PROPERTY, "flow", ["square metres"]);
ratio("出租率", "Occupancy rate", PROPERTY, "stock");

export const MEASURES = new Map(measures);

/** Products named in the production and sales tables. */
export const PRODUCTS: Record<string, string> = {
  汽车: "Vehicles", 整车: "Vehicles", 乘用车: "Passenger vehicles", 商用车: "Commercial vehicles", 新能源汽车: "New energy vehicles", 客车: "Buses", 卡车: "Trucks", 摩托车: "Motorcycles",
  酒类: "Alcoholic drinks", 白酒: "Liquor", 啤酒: "Beer", 茅台酒: "Moutai liquor", 系列酒: "Series liquor", 乳制品: "Dairy products",
  水泥: "Cement", 熟料: "Clinker", 水泥及熟料: "Cement and clinker", 水泥熟料: "Cement and clinker", 水泥和熟料: "Cement and clinker", 骨料: "Aggregates", 商品混凝土: "Ready-mixed concrete",
  钢材: "Steel products", 钢铁: "Steel", 钢: "Crude steel", 粗钢: "Crude steel", 铁: "Pig iron", 生铁: "Pig iron", 商品坯材: "Finished steel", 冷轧碳钢板卷: "Cold-rolled carbon steel", 热轧碳钢板卷: "Hot-rolled carbon steel", 钢管产品: "Steel pipes", 长材产品: "Long steel products", 厚板产品: "Steel plates", 钢铁行业: "Steel",
  煤炭: "Coal", 原煤: "Raw coal", 商品煤: "Commercial coal", 自产煤: "Own-mined coal", 焦炭: "Coke",
  原油: "Crude oil", 天然气: "Natural gas", 可销售天然气: "Marketable natural gas", 成品油: "Refined oil products", 油品: "Oil products", 汽油: "Gasoline", 柴油: "Diesel", 煤油: "Kerosene", 乙烯: "Ethylene", 聚烯烃: "Polyolefins", 甲醇: "Methanol", 乙二醇: "Ethylene glycol", 合成树脂: "Synthetic resins",
  矿产金: "Mined gold", 黄金: "Gold", 矿产铜: "Mined copper", 铜: "Copper", 矿产锌: "Mined zinc", 锌: "Zinc", 矿产银: "Mined silver", 铝: "Aluminium", 电解铝: "Primary aluminium", 氧化铝: "Alumina", 碳酸锂: "Lithium carbonate",
  空调: "Air conditioners", 家用电器: "Home appliances", 消费电器: "Consumer appliances", 通信设备: "Communications equipment", 冰箱: "Refrigerators", 洗衣机: "Washing machines", 电视: "Televisions", 家电: "Home appliances", 家电行业: "Home appliances", 暖通空调: "HVAC equipment",
  生猪: "Hogs", 商品猪: "Market hogs", 屠宰生猪: "Hogs slaughtered", 生鲜猪肉: "Fresh pork", 猪肉产品: "Pork products",
  动力电池系统: "EV battery systems", 储能电池系统: "Energy storage battery systems", 动力电池: "EV batteries", 储能电池: "Energy storage batteries", 电池系统: "Battery systems", 锂离子电池: "Lithium-ion batteries", 晶圆: "Wafers", 化肥: "Fertiliser", 尿素: "Urea",
};

/** How a physical total is written after a product's name. */
export const DIMENSION_NAMES: Partial<Record<Dimension, string>> = { units: "units", tonnes: "tonnes", heads: "head", kWh: "kWh", kW: "kW", "cubic metres": "cubic metres", barrels: "barrels", "cubic feet": "cubic feet", "square metres": "square metres", wafers: "wafers", ounces: "ounces" };

export type Volume = "production" | "sales" | "inventory";
export const VOLUMES: Record<string, Volume> = { 生产量: "production", 产量: "production", 快报产量: "production", 销售量: "sales", 销量: "sales", 快报销量: "sales", 库存量: "inventory", 库存: "inventory" };
export const VOLUME_NAMES: Record<Volume, string> = { production: "Production volume", sales: "Sales volume", inventory: "Inventory volume" };

/** Pages worth laying out, as a Python pattern. */
export const PAGES = "产\\s*销\\s*量|生\\s*产\\s*量|销\\s*售\\s*量|库\\s*存\\s*量|销\\s*量|产\\s*量|门\\s*店|不\\s*良\\s*贷\\s*款\\s*率|净\\s*息\\s*差|净\\s*利\\s*息\\s*收\\s*益\\s*率|拨\\s*备\\s*覆\\s*盖|资\\s*本\\s*充\\s*足\\s*率|新\\s*业\\s*务\\s*价\\s*值|退\\s*保\\s*率|综合成本率|发\\s*电\\s*量|上\\s*网\\s*电\\s*量|客\\s*座\\s*率|周\\s*转\\s*量|签约|出\\s*栏|吞\\s*吐\\s*量|起降架次|用户数|客户数|ARPU|运营数据|装机容量|出货量|加油站";
