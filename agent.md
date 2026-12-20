# 项目规范（Agent Rules）

本文件是本项目的数据源使用规范，所有 Agent 与脚本必须遵守。

## 1. 数据源优先级（强制）

本项目配置了两个通用数据源 + 一个 ETF 份额专用源：

1. **首选：`cn-market-data`（GitHub: `rookie-ricardo/cn-market-data`，Node.js 库）**
2. **备选：`Kokpop eastmoney` skill（Vibe-Trading 工具）**
3. **ETF 份额专用源：上交所官方接口**（两个通用源均不提供 ETF 份额；此类数据直接走本源，不适用下面的降级规则）

规则：

- 任何通用取数请求，**一律先尝试 `cn-market-data`**。
- **只有在 `cn-market-data` 找不到数据或数据有问题时**，才允许降级调用 `Kokpop eastmoney` skill。
- 不允许反过来（先东财后 cn-market-data），也不允许无脑并发双源。
- 降级发生时，须在结果/日志中注明「cn-market-data 未满足，已降级至 eastmoney」及原因。
- ETF 份额（尤其日频历史）不属于两个通用源的覆盖范围，直接按 3.3 使用上交所专用源，无需先做无效尝试，也不算「降级到 eastmoney」。

### 1.1 触发降级的具体条件

满足以下任一条件即视为「找不到数据 / 数据有问题」，可降级：

| 类别 | 具体情形 |
| --- | --- |
| 找不到数据 | 接口抛错、返回空数组/空对象、请求超时或连接失败 |
| 找不到数据 | 标的或数据类型不在该源覆盖范围（如港股、美股、期货、期权——cn-market-data 仅支持沪深 A 股与沪深 ETF） |
| 找不到数据 | 所需字段该源不提供（如龙虎榜、股东户数、限售解禁、券商研报、财经新闻） |
| 找不到数据 | ETF 份额两通用源都不提供 → 直接走 3.3 上交所专用源（不算降级到 eastmoney） |
| 数据有问题 | 返回数值明显异常（价格≤0、成交量/换手率为负、日期非法） |
| 数据有问题 | 数据新鲜度不符要求（最新一根 K 线日期明显滞后于最近交易日） |
| 数据有问题 | 记录条数、复权方式、周期与请求不符，或字段缺失/错位 |
| 数据有问题 | 与另一独立来源交叉核对出现无法解释的显著偏差 |

> 注意：若只是东财侧 `push2his.eastmoney.com` 触发 IP 限流（连接重置 / HTTP 000），
> 这是**备选源自身**的故障，不构成降级理由；此时应等待解封或改用东财其他 host，
> 而不是把 cn-market-data 的正常结果替换掉。

## 2. 数据源能力对照

| 数据类别 | cn-market-data（首选） | eastmoney skill（备选） |
| --- | --- | --- |
| 市场范围 | 沪深 A 股、沪深 ETF | A 股 + 美股/港股财报等 |
| 日/周/15分 K 线 | ✅ `getKlineBars` | ✅ |
| 实时行情 / 盘口 / 逐笔 | ✅ `getOrderBook` / `getTradeTicks` | ✅ |
| 日/分钟资金流 | ✅ `getDailyCapitalFlow` / `getMinuteCapitalFlow` | ✅ `FundFlowTool` |
| 融资融券 | ✅ `getMarginFinancingRecords` | ✅ `MarginTradingTool` |
| 分红记录 | ✅ `getDividendRecords` | — |
| 龙虎榜 | — | ✅ `DragonTigerTool` |
| 股东户数 / 限售解禁 / 大宗交易 | — | ✅ |
| 行业/概念板块 | — | ✅ `SectorInfoTool` |
| 券商研报 / 财经新闻 | — | ✅ |
| 全市场选股 / 代码搜索 | 部分 | ✅ |
| 美股/港股三大报表与主要指标 | — | ✅ |
| ETF 份额 / 日频规模历史 | — | —（走 3.3 上交所专用源） |

对上表中 cn-market-data 标「—」的类别，属于「该源不提供」，可直接用 eastmoney skill，
无需先做无效尝试，但需在记录中说明「cn-market-data 不支持该数据类型」。
ETF 份额两个通用源都不提供，走 3.3 上交所专用源。

## 3. 调用方式

### 3.1 cn-market-data（首选）

- 位置：[package.json](file:///e:/qmt测试/package.json) 所在项目根目录，`node_modules/cn-market-data`。
- ESM 库，须用 `node --input-type=module` 或 `.mjs` 调用。

```js
import { getKlineBars, getDailyCapitalFlow, assertMarketCode } from 'cn-market-data';
assertMarketCode('sh600519');
const bars = await getKlineBars('sh600519', { frequency: '1d', count: 5 });
const flow = await getDailyCapitalFlow('sh600519', { limit: 3 });
```

- 标的代码格式：`sh######` / `sz######`（小写前缀）。

### 3.2 eastmoney skill（备选）

- Skill 定义：[SKILL.md](file:///e:/qmt测试/.agents/skills/eastmoney/SKILL.md)，接口文档见同目录 `references/`。
- 依赖 Vibe-Trading 运行时框架，固定在 [.vibe-trading/agent](file:///e:/qmt测试/.vibe-trading/agent)。
- 脚本须在 `.vibe-trading/agent` 目录下运行（导入根为 `agent/`）。

```python
from src.tools.fund_flow_tool import FundFlowTool
import json
env = json.loads(FundFlowTool().execute(codes=['600519.SH'], period='daily', days=5))
```

- 标的代码格式：`600519.SH` / `000001.SZ`（大写后缀）。
- 限流：东财按源 IP 限流并临时封禁突发请求，请求经共享限速层节流；
  批量取数时调大间隔，可用环境变量 `VIBE_TRADING_EASTMONEY_MIN_INTERVAL`（例如 2.0）。

### 3.3 上交所 ETF 份额官方接口（专用源）

- 端点：`GET https://query.sse.com.cn/commonQuery.do`，参数 `sqlId=COMMON_SSE_ZQPZ_ETFZL_XXPL_ETFGM_SEARCH_L`、
  `STAT_DATE=YYYY-MM-DD`、`isPagination=true`、`pageHelp.pageSize=10000`、`pageHelp.pageNo=1`；
  Header 需带 `Referer: https://www.sse.com.cn/`。
- 免费、免 token、无需登录。按日归档，可查历史日期（实测 2021-01-04 起有数据，
  510720 自上市日 2024-05-15 起逐日可得），远超券商 APP 的「近一年」前端限制。
- 一次请求返回当日全部上交所 ETF（`TOT_VOL` 为份额，单位万份，换算亿份除以 1e4），
  因此需按交易日逐日请求；`ETF_TYPE` 为单市/跨市/跨境等。
- 深交所 ETF 只有当前快照、无历史，不适用本端点；510720 在上交所，不受影响。
- T 日晚为预估、T+1 早间确认；取已完成的交易日不受影响。

## 4. 通用约定

- 原始返回与降级决策需留痕，便于复现与审计。
- 数据清洗、复权口径、交易日历等处理逻辑在两个源之间应保持一致，避免因切换数据源引入口径差异。
- ETF 份额统一以 `TOT_VOL`（万份）为准，换算亿份除以 1e4；已与天天基金季度末总份额交叉核对
  （2025-06-30 均为 16.32 亿份），确认与券商 APP 场内份额口径一致。
- 本规范变更须同步更新本文件。
