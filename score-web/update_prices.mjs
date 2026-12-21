// 更新 ETF(510720) 与指数(000151) 收盘价 + 日K线(OHLCV)
// 数据源：腾讯 fqkline 接口直连
// 关键差异：
//   price_*.csv（打分用）→ ETF 走不复权（收盘立刻正确，qfq 收盘后有 1-2h 延迟）
//   kline_*.csv（K线图用）→ 走 qfq 前复权（券商口径，22:00 晚跑时复权因子肯定已更新）
//   指数 000151 无复权问题，都用 qfq
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const analysis = path.join(here, '..', 'analysis');

// 腾讯 fqkline：param=代码,day,,,count,fq
// fq = '' (空) → 不复权原始价；fq = 'qfq' → 前复权
// 每行格式 [date, open, close, high, low, volume] —— close 在 index 2
async function fetchBars(code, count = 2000, fq = 'qfq') {
  const url = `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${code},day,,,${count},${fq}`;
  const r = await fetch(url).then(r => r.json());
  const root = r.data?.[code];
  if (!root) throw new Error(`no response for ${code}: ${JSON.stringify(r).slice(0, 200)}`);
  // 优先取 qfqday（前复权），回退 day（不复权）
  const day = fq === 'qfq' ? (root.qfqday ?? root.day) : (root.day ?? root.qfqday);
  if (!day || day.length === 0) throw new Error(`empty data for ${code}, fq=${fq}`);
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

async function update(code, fp, fields, fq = 'qfq') {
  const bars = await fetchBars(code, 2000, fq);
  const rows = bars.map(b => fields.map(f => String(b[f])));
  const old = existsSync(fp) ? readCsv(fp).rows.length : 0;
  writeCsv(fp, fields, rows);
  const last = rows[rows.length - 1];
  const last2 = rows[rows.length - 2];
  const isSame = last[0] === last2[0];  // 临时值常 OHLC 全相同
  console.log(`${code} [${fq}] : ${old} → ${rows.length} 行，最新 ${last[0]} close=${last[fields.indexOf('close')]}${isSame ? ' ⚠️ 盘中临时值' : ''}`);
}

// price_*.csv：ETF 走不复权（收盘立刻正确），指数走 qfq（无延迟）
await update('sh510720', path.join(analysis, 'price_510720.csv'), ['date', 'close'], '');
await update('sh000151', path.join(analysis, 'price_000151.csv'), ['date', 'close'], 'qfq');
// kline_*.csv：都走 qfq（券商口径，22:00 晚跑时复权因子肯定已更新）
await update('sh510720', path.join(analysis, 'kline_510720.csv'), ['date', 'open', 'high', 'low', 'close', 'volume'], 'qfq');
await update('sh000151', path.join(analysis, 'kline_000151.csv'), ['date', 'open', 'high', 'low', 'close', 'volume'], 'qfq');
