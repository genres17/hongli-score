'use client';

import { useCallback, useEffect, useRef, useState, type MouseEvent, type WheelEvent, type ReactNode } from 'react';
import { aggregate, MA, MACD, KDJ, type Bar } from './kline-utils';
import ZoomBar from './ZoomBar';

type KData = { etf: Bar[]; idx: Bar[] };
type Period = 'day' | 'week' | 'month';
type Sub = 'macd' | 'kdj';

const MA_COLORS: Record<string, string> = {
  'MA5': '#e11d48', 'MA10': '#ea580c', 'MA20': '#ca8a04', 'MA60': '#2563eb', 'MA250': '#7c3aed',
};
const MA_KEYS = ['MA5', 'MA10', 'MA20', 'MA60', 'MA250'] as const;

function hoverIndex(e: MouseEvent<SVGSVGElement>, W: number, padL: number, iw: number, n: number) {
  const rect = e.currentTarget.getBoundingClientRect();
  const vx = (e.clientX - rect.left) * (W / rect.width);
  return Math.max(0, Math.min(n - 1, Math.round((vx - padL) / iw * (n - 1))));
}

function Tip({ left, children }: { left: number; children: ReactNode }) {
  return <div className="tip" style={{ left: `${Math.max(10, Math.min(90, left))}%` }}>{children}</div>;
}

function Segmented<T extends string>({ value, options, onChange }: {
  value: T; options: { v: T; label: string }[]; onChange: (v: T) => void;
}) {
  return (
    <div className="seg">
      {options.map(o => (
        <button key={o.v} className={value === o.v ? 'on' : ''} onClick={() => onChange(o.v)}>{o.label}</button>
      ))}
    </div>
  );
}

const fmtPct = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;

export default function KLineChart({ data }: { data: KData }) {
  const [target, setTarget] = useState<'etf' | 'idx'>('idx');
  const [period, setPeriod] = useState<Period>('day');
  const [sub, setSub] = useState<Sub>('macd');
  const [hv, setHv] = useState<number | null>(null);
  const panRef = useRef<{ active: boolean; startX: number; startZoom: { start: number; end: number } }>({
    active: false, startX: 0, startZoom: { start: 0, end: 1 },
  });
  // 初始/切换时默认 zoom 到近一个月：日线约 22 根、周线 4 根、月线 1 根
  const defaultZoom = (total: number, p: Period) => {
    const win = p === 'day' ? 22 : p === 'week' ? 4 : 1;
    const start = Math.max(0, total - win) / Math.max(1, total);
    return { start, end: 1 };
  };
  const raw = data[target] || [];
  const bars = aggregate(raw, period);
  const n = bars.length;
  const [zoom, setZoom] = useState(() => defaultZoom(data.idx?.length || 0, 'day'));

  // target/period 切换时重算 zoom（数据长度变了）
  useEffect(() => { setZoom(defaultZoom(n, period)); setHv(null); }, [target, period, n]);

  const i0 = Math.floor(n * zoom.start);
  const i1 = Math.max(i0 + 2, Math.ceil(n * zoom.end));
  const view = bars.slice(i0, i1);
  const m = view.length;
  const isZoomed = zoom.start > 0.002 || zoom.end < 0.998;

  // +/- 按钮缩放：固定右侧（最新数据）不动，只缩左侧
  const zoomBy = (factor: number) => {
    const oldRange = zoom.end - zoom.start;
    const newRange = Math.max(0.04, Math.min(1, oldRange * factor));
    // 固定 end，只移动 start
    let ns = zoom.end - newRange;
    ns = Math.max(0, ns);
    setZoom({ start: ns, end: zoom.end });
    setHv(null);
  };
  const zoomIn = () => zoomBy(1 / 1.25);   // 放大：窗口缩小到 80%
  const zoomOut = () => zoomBy(1.25);      // 缩小：窗口放大到 125%
  const canZoomIn = (zoom.end - zoom.start) > 0.05;
  const canZoomOut = (zoom.end - zoom.start) < 0.99;

  const maFull: Record<string, (number | null)[]> = {};
  for (const key of MA_KEYS) maFull[key] = MA(bars, parseInt(key.slice(2)));
  const macdFull = MACD(bars);
  const kdjFull = KDJ(bars);
  // 切片到当前 view 区间，MA/MACD/KDJ 在全量 bars 上计算后再 slice，
  // 这样简单 MA 不因窗口太窄而变成 null，MACD/KDJ 的 EMA 也保留了完整记忆
  const ma: Record<string, (number | null)[]> = {};
  for (const key of MA_KEYS) ma[key] = maFull[key].slice(i0, i1);
  const macd = {
    dif: macdFull.dif.slice(i0, i1),
    dea: macdFull.dea.slice(i0, i1),
    hist: macdFull.hist.slice(i0, i1),
  };
  const kdj = {
    K: kdjFull.K.slice(i0, i1),
    D: kdjFull.D.slice(i0, i1),
    J: kdjFull.J.slice(i0, i1),
  };

  // 布局
  const W = 960, padL = 52, padR = 14;
  const iw = W - padL - padR;
  const mainH = 320, subH = 110, gap = 34;
  const H = mainH + gap + subH + 24;
  const mainT = 8, mainB = mainT + mainH;
  const subT = mainB + gap, subB = subT + subH;

  let lo = Math.min(...view.map(b => b.low)), hi = Math.max(...view.map(b => b.high));
  const span = hi - lo || 1;
  lo -= span * 0.05; hi += span * 0.05;
  const step = iw / Math.max(m, 1);
  const bw = Math.max(1, step * 0.62);
  const x = (i: number) => padL + step * (i + 0.5);
  const yP = (v: number) => mainT + mainH - ((v - lo) / (hi - lo)) * mainH;
  const priceTicks = Array.from({ length: 5 }, (_, i) => lo + (hi - lo) * i / 4);

  // 副图数值域与映射
  let subSeries: { key: string; color: string; vals: number[] }[] = [];
  let subZero = 0;
  let ySub: (v: number) => number;
  let kLo = 0, kHi = 100;
  if (sub === 'macd') {
    subSeries = [
      { key: 'DIF', color: '#eab308', vals: macd.dif },
      { key: 'DEA', color: '#2563eb', vals: macd.dea },
    ];
    const mVal = Math.max(...macd.dif.map(Math.abs), ...macd.dea.map(Math.abs), ...macd.hist.map(Math.abs), 0.0001);
    subZero = subT + subH / 2;
    ySub = (v: number) => subZero - (v / mVal) * (subH / 2) * 0.92;
  } else {
    subSeries = [
      { key: 'K', color: '#eab308', vals: kdj.K },
      { key: 'D', color: '#2563eb', vals: kdj.D },
      { key: 'J', color: '#db2777', vals: kdj.J },
    ];
    // J 值周/月会超 0~100，动态定域避免溢出副图
    const allKDJ = [...kdj.K, ...kdj.D, ...kdj.J];
    let lo = Math.min(...allKDJ), hi = Math.max(...allKDJ);
    const pad = Math.max(5, (hi - lo) * 0.08);
    kLo = Math.max(-20, lo - pad); kHi = Math.min(120, hi + pad);
    ySub = (v: number) => subB - ((v - kLo) / (kHi - kLo)) * subH;
  }

  const hb = hv === null ? null : view[hv];
  const prevClose = hv !== null && i0 + hv > 0 ? bars[i0 + hv - 1].close : null;
  const dayChg = prevClose !== null && hb ? (hb.close - prevClose) / prevClose : null;

  const onWheel = (e: WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const vx = (e.clientX - rect.left) * (W / rect.width);
    const p = Math.max(0, Math.min(1, (vx - padL) / iw));
    const oldRange = zoom.end - zoom.start;
    const factor = e.deltaY > 0 ? 1.18 : 1 / 1.18;
    const newRange = Math.max(0.04, Math.min(1, oldRange * factor));
    const center = zoom.start + oldRange * p;
    let ns = Math.max(0, Math.min(1 - newRange, center - newRange * p));
    let ne = ns + newRange;
    if (ne > 1) { ne = 1; ns = 1 - newRange; }
    setZoom({ start: ns, end: ne });
    setHv(null);
  };

  useEffect(() => {
    const onMove = (e: globalThis.MouseEvent) => {
      if (!panRef.current.active) return;
      const svgEl = document.querySelector('.kline-svg') as SVGSVGElement | null;
      if (!svgEl) return;
      const rect = svgEl.getBoundingClientRect();
      const pxPerPct = rect.width * iw / W;
      const dx = e.clientX - panRef.current.startX;
      const dp = -dx / pxPerPct;
      const { start, end } = panRef.current.startZoom;
      const range = end - start;
      let ns = Math.max(0, Math.min(1 - range, start + dp));
      const ne = ns + range;
      if (ne > 1) { ns = 1 - range; }
      setZoom({ start: ns, end: ne });
    };
    const onUp = () => { if (panRef.current.active) { panRef.current.active = false; document.body.style.cursor = ''; } };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  }, [iw, W]);

  const onMouseDown = (e: MouseEvent<SVGSVGElement>) => {
    if (!isZoomed) return;
    panRef.current = { active: true, startX: e.clientX, startZoom: { start: zoom.start, end: zoom.end } };
    document.body.style.cursor = 'grabbing';
  };

  const updateZoom = useCallback((s: number, e2: number) => { setZoom({ start: s, end: e2 }); setHv(null); }, []);

  return (
    <div className="kline">
      <div className="kline-toolbar">
        <div className="tool-group">
          <span className="tool-label">标的</span>
          <Segmented<'etf' | 'idx'> value={target} onChange={setTarget}
            options={[{ v: 'etf', label: 'ETF' }, { v: 'idx', label: '指数' }]} />
        </div>
        <div className="tool-group">
          <span className="tool-label">周期</span>
          <Segmented<Period> value={period} onChange={setPeriod}
            options={[{ v: 'day', label: '日线' }, { v: 'week', label: '周线' }, { v: 'month', label: '月线' }]} />
        </div>
        <div className="tool-group">
          <span className="tool-label">副图</span>
          <Segmented<Sub> value={sub} onChange={setSub}
            options={[{ v: 'macd', label: 'MACD' }, { v: 'kdj', label: 'KDJ' }]} />
        </div>
      </div>

      <div className="ma-legend">
        {MA_KEYS.map(key => (
          <span key={key} style={{ color: MA_COLORS[key] }}>■ {key}</span>
        ))}
        <span className="ma-note">均线基于{period === 'day' ? '日' : period === 'week' ? '周' : '月'}线收盘价（前复权）</span>
      </div>

      <div className="chart">
        <div className="zoom-tools">
          <span>{isZoomed ? `${m} 条 / 共 ${n} 条` : `全量 ${n} 条`}</span>
          <span style={{ flex: 1 }} />
          <button className="zoom-btn" onClick={zoomOut} disabled={!canZoomOut} title="缩小">−</button>
          <button className="zoom-btn" onClick={zoomIn} disabled={!canZoomIn} title="放大">+</button>
          {isZoomed && (
            <button className="zoom-reset" onClick={() => { setZoom({ start: 0, end: 1 }); setHv(null); }}>重置</button>
          )}
        </div>
        <svg viewBox={`0 0 ${W} ${H}`}
          className={`kline-svg ${isZoomed ? 'is-zoomed' : ''} ${panRef.current.active ? 'is-panning' : ''}`}
          onMouseMove={e => { if (!panRef.current.active) setHv(hoverIndex(e, W, padL, iw, m)); }}
          onMouseLeave={() => { if (!panRef.current.active) setHv(null); }}
          onMouseDown={onMouseDown}
          onWheel={onWheel}
          onDoubleClick={() => { if (isZoomed) { setZoom({ start: 0, end: 1 }); setHv(null); } }}
        >
          {priceTicks.map((v, i) => (
            <g key={i}>
              <line x1={padL} y1={yP(v)} x2={W - padR} y2={yP(v)} stroke="#eef1f5" />
              <text x={padL - 6} y={yP(v) + 3} textAnchor="end" fontSize="10" fill="#9ca3af">{v.toFixed(target === 'etf' ? 3 : 0)}</text>
            </g>
          ))}
          {view.map((b, i) => {
            const up = b.close >= b.open;
            const c = up ? '#dc2626' : '#16a34a';
            const top = Math.min(yP(b.open), yP(b.close));
            const h = Math.max(1, Math.abs(yP(b.open) - yP(b.close)));
            return (
              <g key={i}>
                <line x1={x(i)} y1={yP(b.high)} x2={x(i)} y2={yP(b.low)} stroke={c} strokeWidth="1" />
                <rect x={x(i) - bw / 2} y={top} width={bw} height={h} fill={c} />
              </g>
            );
          })}
          {MA_KEYS.map(key => (
            <path key={key} d={ma[key].map((v, i) => v === null ? '' : `${i && ma[key][i - 1] !== null ? 'L' : 'M'} ${x(i).toFixed(1)} ${yP(v).toFixed(1)}`).join(' ')}
              fill="none" stroke={MA_COLORS[key]} strokeWidth="1.3" opacity="0.9" />
          ))}

          <line x1={padL} y1={subT - 8} x2={W - padR} y2={subT - 8} stroke="#e5e7eb" />
          {sub === 'macd' && <line x1={padL} y1={subZero} x2={W - padR} y2={subZero} stroke="#e5e7eb" strokeDasharray="3 3" />}
          {sub === 'kdj' && [20, 50, 80].map(v => (
            <line key={v} x1={padL} y1={ySub(Math.max(kLo, Math.min(kHi, v)))} x2={W - padR} y2={ySub(Math.max(kLo, Math.min(kHi, v)))} stroke="#f1f5f9" />
          ))}
          {sub === 'macd' && macd.hist.map((v, i) => (
            <rect key={i} x={x(i) - bw / 2} y={Math.min(subZero, ySub(v))} width={bw}
              height={Math.max(0.5, Math.abs(ySub(v) - subZero))} fill={v >= 0 ? '#dc2626' : '#16a34a'} opacity="0.7" />
          ))}
          {subSeries.map(s => (
            <path key={s.key} d={s.vals.map((v, i) => `${i ? 'L' : 'M'} ${x(i).toFixed(1)} ${ySub(v).toFixed(1)}`).join(' ')}
              fill="none" stroke={s.color} strokeWidth="1.3" />
          ))}
          <text x={padL + 4} y={subT + 12} fontSize="10" fill="#64748b">
            {sub === 'macd' ? 'MACD(12,26,9)' : 'KDJ(9,3,3)'}
          </text>
          {subSeries.map((s, i) => (
            <text key={s.key} x={padL + 92 + i * 52} y={subT + 12} fontSize="10" fill={s.color}>{s.key}</text>
          ))}

          {hb && !panRef.current.active && (
            <g>
              <line x1={x(hv!)} y1={mainT} x2={x(hv!)} y2={subB} stroke="#64748b" strokeDasharray="3 3" />
              <line x1={padL} y1={yP(hb.close)} x2={W - padR} y2={yP(hb.close)} stroke="#94a3b8" strokeDasharray="3 3" opacity="0.6" />
            </g>
          )}
          <text x={padL} y={H - 4} fontSize="10" fill="#9ca3af">{view[0]?.date}</text>
          <text x={W - padR} y={H - 4} textAnchor="end" fontSize="10" fill="#9ca3af">{view[m - 1]?.date}</text>
        </svg>

        <ZoomBar
          start={zoom.start} end={zoom.end} onChange={updateZoom}
          fullStart={bars[0]?.date} fullEnd={bars[n - 1]?.date}
          winStart={view[0]?.date} winEnd={view[m - 1]?.date}
        />

        {hb && (
          <Tip left={x(hv!) / W * 100}>
            <div className="tip-date">{hb.date} · {target === 'etf' ? 'ETF' : '指数'} · {period === 'day' ? '日线' : period === 'week' ? '周线' : '月线'}</div>
            <div className="tip-line"><span>开盘</span><b>{hb.open.toFixed(3)}</b></div>
            <div className="tip-line"><span>最高</span><b>{hb.high.toFixed(3)}</b></div>
            <div className="tip-line"><span>最低</span><b>{hb.low.toFixed(3)}</b></div>
            <div className="tip-line"><span>收盘</span><b>{hb.close.toFixed(3)}</b></div>
            {prevClose !== null && (
              <div className="tip-line"><span>昨收</span><b>{prevClose.toFixed(3)}</b></div>
            )}
            {dayChg !== null && (
              <div className="tip-line"><span>涨跌</span><b className={dayChg >= 0 ? 'k-up' : 'k-down'}>{fmtPct(dayChg * 100)}</b></div>
            )}
            <div className="tip-sep" />
            {MA_KEYS.map(key => (
              <div className="tip-line" key={key}>
                <span style={{ color: MA_COLORS[key] }}>{key}</span>
                <b>{ma[key][hv!] === null ? '—' : ma[key][hv!]!.toFixed(3)}</b>
              </div>
            ))}
            <div className="tip-sep" />
            {sub === 'macd' ? (
              <>
                <div className="tip-line"><span style={{ color: '#eab308' }}>DIF</span><b>{macd.dif[hv!].toFixed(3)}</b></div>
                <div className="tip-line"><span style={{ color: '#2563eb' }}>DEA</span><b>{macd.dea[hv!].toFixed(3)}</b></div>
                <div className="tip-line"><span>MACD柱</span><b className={macd.hist[hv!] >= 0 ? 'k-up' : 'k-down'}>{macd.hist[hv!].toFixed(3)}</b></div>
              </>
            ) : (
              <>
                <div className="tip-line"><span style={{ color: '#eab308' }}>K</span><b>{kdj.K[hv!].toFixed(1)}</b></div>
                <div className="tip-line"><span style={{ color: '#2563eb' }}>D</span><b>{kdj.D[hv!].toFixed(1)}</b></div>
                <div className="tip-line"><span style={{ color: '#db2777' }}>J</span><b>{kdj.J[hv!].toFixed(1)}</b></div>
              </>
            )}
          </Tip>
        )}
      </div>
    </div>
  );
}
