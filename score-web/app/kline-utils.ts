// K线周期聚合与技术指标计算（纯函数，前端调用）
export type Bar = { date: string; open: number; high: number; low: number; close: number; volume: number };

// 把日线按周/月聚合；日线直接返回
export function aggregate(bars: Bar[], period: 'day' | 'week' | 'month'): Bar[] {
  if (period === 'day') return bars;
  const bucket = (d: string) => {
    const dt = new Date(d + 'T00:00:00');
    if (period === 'month') return d.slice(0, 7);
    // 以周一为周起始
    const day = dt.getDay() || 7;
    dt.setDate(dt.getDate() - day + 1);
    return dt.toISOString().slice(0, 10);
  };
  const out: Bar[] = [];
  let cur = '', acc: Bar | null = null;
  for (const b of bars) {
    const k = bucket(b.date);
    if (k !== cur) {
      if (acc) out.push(acc);
      cur = k;
      acc = { date: b.date, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume };
    } else if (acc) {
      acc.high = Math.max(acc.high, b.high);
      acc.low = Math.min(acc.low, b.low);
      acc.close = b.close;
      acc.volume += b.volume;
      // date 取该周期最后一根的日期
      acc.date = b.date;
    }
  }
  if (acc) out.push(acc);
  return out;
}

// 简单移动平均，窗口不足返回 null
export function MA(bars: Bar[], n: number): (number | null)[] {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].close;
    if (i >= n) sum -= bars[i - n].close;
    out.push(i >= n - 1 ? sum / n : null);
  }
  return out;
}

// EMA，返回与输入等长
function EMA(vals: number[], n: number): number[] {
  const k = 2 / (n + 1);
  const out: number[] = [];
  let prev = vals[0] ?? 0;
  for (const v of vals) {
    prev = v * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

// MACD: DIF=EMA12-EMA26, DEA=EMA9(DIF), 柱=2*(DIF-DEA)
export function MACD(bars: Bar[]) {
  const closes = bars.map(b => b.close);
  const e12 = EMA(closes, 12), e26 = EMA(closes, 26);
  const dif = closes.map((_, i) => e12[i] - e26[i]);
  const dea = EMA(dif, 9);
  const hist = dif.map((v, i) => 2 * (v - dea[i]));
  return { dif, dea, hist };
}

// KDJ: RSV9 -> K/D/J（K、D 初值 50）
export function KDJ(bars: Bar[]) {
  const K: number[] = [], D: number[] = [], J: number[] = [];
  let k = 50, d = 50;
  for (let i = 0; i < bars.length; i++) {
    const s = Math.max(0, i - 8);
    const win = bars.slice(s, i + 1);
    const high = Math.max(...win.map(b => b.high));
    const low = Math.min(...win.map(b => b.low));
    const rsv = high === low ? 50 : (bars[i].close - low) / (high - low) * 100;
    k = (2 / 3) * k + (1 / 3) * rsv;
    d = (2 / 3) * d + (1 / 3) * k;
    K.push(k); D.push(d); J.push(3 * k - 2 * d);
  }
  return { K, D, J };
}

// 打分走势的操作区间
export type Zone = 'buy' | 'sell' | 'watch';

// 依据打分、ETF收盘价与死叉标记，计算每日所属区间：
//   买入区：打分 >= 60（适合买入）
//   卖出区：有效死叉日前后各 2 天
//   观望区：离开卖出区后、到下一次买入区前的中间状态（替代原「减仓区」）
// 假死叉过滤：死叉后 GAP 个交易日内若出现金叉且价格相近，视作短暂噪声，
// 跳过该死叉，卖出区延后到下一次有效死叉。
// 但「低分死叉优先」：死叉日分数已 ≤35（减仓/高抛档）时，基本面已确认该卖，
// 不再做假死叉过滤，避免把明确的卖出信号滤掉（如 9/7）。
const LOW_SCORE = 35;
export function computeZones(
  scores: number[], closes: number[], deathFlags: boolean[], devIdx: number[]
): Zone[] {
  const n = scores.length;
  const zones: Zone[] = new Array(n).fill('watch');

  const sma = (vals: number[], win: number) => {
    const out: (number | null)[] = new Array(vals.length).fill(null);
    let sum = 0;
    for (let i = 0; i < vals.length; i++) {
      sum += vals[i];
      if (i >= win) sum -= vals[i - win];
      if (i >= win - 1) out[i] = sum / win;
    }
    return out;
  };
  const m5 = sma(closes, 5), m10 = sma(closes, 10);

  // 金叉：MA5 上穿 MA10
  const goldens: number[] = [];
  for (let i = 1; i < n; i++) {
    if (m5[i] != null && m10[i] != null && m5[i - 1] != null && m10[i - 1] != null &&
        m5[i]! >= m10[i]! && m5[i - 1]! < m10[i - 1]!) goldens.push(i);
  }

  const GAP = 5;          // 死叉后金叉间隔特别短
  const PRICE_TOL = 0.01; // 且价格相近（1% 以内）→ 视为假死叉
  // 假死叉过滤：仅对高分死叉生效（低分死叉已单独直接触发卖出）
  const isFake = (d: number) => goldens.some(g => g > d && g - d <= GAP &&
    Math.abs(closes[g] - closes[d]) / closes[d] <= PRICE_TOL);

  // 状态机：进入买入区(armed) → 指数高于MA250约5% → 有效死叉 → 卖出区(±2)；
  // 卖出后锁定，须等下一次新的买入才能再次触发卖出。
  // 「低分死叉优先」：死叉日分数≤35（高抛档，打分引擎已判定卖出）时，直接触发卖出，
  // 不受卖出锁定与假死叉过滤限制（如 9/7 分数5.9 虽紧接 8/19 卖出仍应标出）。
  let armed = false;
  let prevBuy = false;
  for (let i = 0; i < n; i++) {
    const buy = scores[i] >= 60;
    if (buy && !prevBuy) armed = true; // 新买入事件
    const death = deathFlags[i] && devIdx[i] >= 0.05;
    const lowScoreDeath = death && scores[i] <= LOW_SCORE;   // 高抛档死叉：直接卖出
    const highScoreDeath = armed && death && !isFake(i);     // 高分死叉：走状态机
    if (lowScoreDeath || highScoreDeath) {
      for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) zones[j] = 'sell';
      armed = false;
    }
    prevBuy = buy;
  }
  // 买入区：分数达标且未被卖出区占用
  for (let i = 0; i < n; i++) {
    if (zones[i] === 'watch' && scores[i] >= 60) zones[i] = 'buy';
  }
  return zones;
}
