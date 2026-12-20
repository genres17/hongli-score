// 更新 ETF(510720) 与指数(000151) 收盘价 + 日K线(OHLCV)
// 数据源：腾讯 fqkline 接口（包 cn-market-data 源码声明 qfq 但实测返回不复权，故直连）
// 口径：前复权(qfq)，与券商软件一致；全量覆盖拉取，避免新旧行混杂
// 用法：node update_prices.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const analysis = path.join(here, '..', 'analysis');

// 腾讯 fqkline：param=代码,day,,,count,qfq → data.code.qfqday
// 每行格式 [date, open, close, high, low, volume] —— 注意 close 在 index 2
async function fetchQfqBars(code, count = 2000) {
  const qcode = code.replace(/^(sh|sz)/, '$1');
  const url = `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${qcode},day,,,${count},qfq`;
  const r = await fetch(url).then(r => r.json());
  const day = r.data?.[qcode]?.qfqday ?? r.data?.[qcode]?.day;
  if (!day || day.length === 0) throw new Error(`no data for ${code}: ${JSON.stringify(r).slice(0, 200)}`);
  return day.map(row => ({
    date: row[0], open: +row[1], close: +row[2], high: +row[3], low: +row[4], volume: +row[5],
  }));
}

function readCsv(fp) {
  const lines = readFileSync(fp, 'utf-8').trim().split(/\r?\n/);
  return { head: lines[0].split(','), rows: lines.slice(1).map(l => l.split(',')) };
}
function writeCsv(fp, head, rows) {
  writeFileSync(fp, '\r\n' + [head.join(','), ...rows.map(r => r.join(','))].join('\r\n'), 'utf-8');
}

async function update(code, fp, fields) {
  const bars = await fetchQfqBars(code, 2000);
  const rows = bars.map(b => fields.map(f => String(b[f])));
  const old = existsSync(fp) ? readCsv(fp).rows.length : 0;
  writeCsv(fp, fields, rows);
  const last = rows[rows.length - 1];
  console.log(`${code}: ${old} → ${rows.length} 行，最新 ${last[0]} close=${last[fields.indexOf('close')]}`);
}

await update('sh510720', path.join(analysis, 'price_510720.csv'), ['date', 'close']);
await update('sh000151', path.join(analysis, 'price_000151.csv'), ['date', 'close']);
await update('sh510720', path.join(analysis, 'kline_510720.csv'), ['date', 'open', 'high', 'low', 'close', 'volume']);
await update('sh000151', path.join(analysis, 'kline_000151.csv'), ['date', 'open', 'high', 'low', 'close', 'volume']);
