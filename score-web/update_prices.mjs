// 增量更新 ETF(510720) 与指数(000151) 收盘价，数据源：cn-market-data（项目首选源）
// 同时导出 510720 日K线(OHLCV)供前端蜡烛图使用
// 用法：在 score-web 目录运行  node update_prices.mjs
import { getKlineBars } from 'cn-market-data';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const analysis = path.join(here, '..', 'analysis');

function readCsv(fp) {
  const lines = readFileSync(fp, 'utf-8').trim().split(/\r?\n/);
  const head = lines[0].split(',');
  const rows = lines.slice(1).map(l => l.split(','));
  return { head, rows };
}
function writeCsv(fp, head, rows) {
  writeFileSync(fp, '\r\n' + [head.join(','), ...rows.map(r => r.join(','))].join('\r\n'), 'utf-8');
}
function lastDate(rows) { return rows.length ? rows[rows.length - 1][0] : '2000-01-01'; }

async function update(code, fp) {
  const { head, rows } = readCsv(fp);
  const last = lastDate(rows);
  // 多取一些以覆盖，之后按日期去重
  const bars = await getKlineBars(code, { frequency: '1d', count: 40 });
  const map = new Map(rows.map(r => [r[0], r]));
  let added = 0;
  for (const b of bars) {
    const d = b.time.slice(0, 10);
    if (d <= last) continue;
    map.set(d, [d, String(b.close)]);
    added++;
  }
  const out = [...map.values()].sort((a, b) => a[0].localeCompare(b[0]));
  writeCsv(fp, head, out);
  console.log(`${code}: 新增 ${added} 行，最新 ${out[out.length - 1][0]} 收盘 ${out[out.length - 1][1]}`);
}

// 导出日K线(OHLCV)供前端蜡烛图；保留历史、按日期去重
// count 取足够长以覆盖周/月线 MA250 计算所需历史
async function updateKline(code, fp) {
  const head = ['date', 'open', 'high', 'low', 'close', 'volume'];
  const rows = existsSync(fp) ? readCsv(fp).rows : [];
  const bars = await getKlineBars(code, { frequency: '1d', count: 2000 });
  const map = new Map(rows.map(r => [r[0], r]));
  let added = 0;
  for (const b of bars) {
    const d = b.time.slice(0, 10);
    if (!map.has(d)) added++;
    map.set(d, [d, b.open, b.high, b.low, b.close, b.volume].map(String));
  }
  const out = [...map.values()].sort((a, b) => a[0].localeCompare(b[0]));
  writeCsv(fp, head, out);
  console.log(`${code} K线: 共 ${out.length} 行，新增 ${added} 行，最新 ${out[out.length - 1][0]} OHLC ${out[out.length - 1].slice(1, 5).join('/')}`);
}

await update('sh510720', path.join(analysis, 'price_510720.csv'));
await update('sh000151', path.join(analysis, 'price_000151.csv'));
await updateKline('sh510720', path.join(analysis, 'kline_510720.csv'));
await updateKline('sh000151', path.join(analysis, 'kline_000151.csv'));
