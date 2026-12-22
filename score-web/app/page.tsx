'use client';

import { useCallback, useEffect, useRef, useState, type MouseEvent, type WheelEvent, type ReactNode } from 'react';
import KLineChart from './KLineChart';
import ZoomBar from './ZoomBar';
import { computeZones, type Bar, type Zone } from './kline-utils';

const ZONE_META: Record<Zone, { label: string; fill: string; color: string }> = {
  buy: { label: '买入区', fill: 'rgba(220,38,38,.085)', color: '#b91c1c' },
  sell: { label: '卖出区', fill: 'rgba(22,163,74,.10)', color: '#15803d' },
  watch: { label: '观望区', fill: 'rgba(148,163,184,.06)', color: '#64748b' },
};

type Row = {
  date: string; etf: number; idx: number; share: number; score: number;
  signal: string; dev_idx: number; below_days: number; above_days: number; share_pct: number;
  price_pct: number; sfm: number; s_dev: number; s_days: number;
  s_share: number; s_price: number; s_sfm: number; death_cross: boolean;
  share_estimated?: boolean; share_date?: string;
};
type Payload = {
  updated: string; latest: Row; history: Row[]; kline: { etf: Bar[]; idx: Bar[] };
  weights: Record<string, number>;
};

const SIGNAL_STYLE: Record<string, { color: string; bg: string; desc: string }> = {
  '强烈买入': { color: '#b91c1c', bg: '#fee2e2', desc: '多重因子共振，估值与资金均在低位，适合加大配置' },
  '买入': { color: '#dc2626', bg: '#fef2f2', desc: '因子偏多，可分批建仓' },
  '持有': { color: '#a16207', bg: '#fef9c3', desc: '多空因素均衡，维持现有仓位' },
  '减仓': { color: '#15803d', bg: '#dcfce7', desc: '因子偏空，注意锁定收益' },
  '高抛': { color: '#166534', bg: '#dcfce7', desc: '份额流出且指数高位，出现死叉，适合减仓兑现' },
};

function gradeOf(score: number): string {
  if (score >= 70) return '强烈买入';
  if (score >= 60) return '买入';
  if (score >= 45) return '持有';
  if (score >= 35) return '减仓';
  return '高抛';
}

// 鼠标横坐标 → 数据索引
function hoverIndex(e: MouseEvent<SVGSVGElement>, W: number, padL: number, iw: number, n: number) {
  const rect = e.currentTarget.getBoundingClientRect();
  const vx = (e.clientX - rect.left) * (W / rect.width);
  return Math.max(0, Math.min(n - 1, Math.round((vx - padL) / iw * (n - 1))));
}

// 悬浮详情框
function Tip({ left, children }: { left: number; children: ReactNode }) {
  return <div className="tip" style={{ left: `${Math.max(9, Math.min(91, left))}%` }}>{children}</div>;
}

// 半圆仪表盘
function Gauge({ score }: { score: number }) {
  const R = 120, cx = 160, cy = 150;
  const arc = Math.PI * R;
  const fill = (score / 100) * arc;
  const ang = Math.PI - (score / 100) * Math.PI;
  // 极短尖针：只到大字右外围（R-70），不进入中心标签区
  const needle = R - 70;
  const nx = cx + needle * Math.cos(ang), ny = cy - needle * Math.sin(ang);
  const sig = gradeOf(score);
  const st = SIGNAL_STYLE[sig];
  return (
    <svg viewBox="0 0 320 190" className="gauge">
      <defs>
        <linearGradient id="gg" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#16a34a" />
          <stop offset="45%" stopColor="#eab308" />
          <stop offset="75%" stopColor="#f97316" />
          <stop offset="100%" stopColor="#dc2626" />
        </linearGradient>
      </defs>
      <path d={`M ${cx - R} ${cy} A ${R} ${R} 0 0 1 ${cx + R} ${cy}`}
        fill="none" stroke="#eef1f5" strokeWidth="22" strokeLinecap="round" />
      <path d={`M ${cx - R} ${cy} A ${R} ${R} 0 0 1 ${cx + R} ${cy}`}
        fill="none" stroke="url(#gg)" strokeWidth="22" strokeLinecap="round"
        strokeDasharray={`${fill} ${arc}`} />
      <line x1={cx} y1={cy} x2={nx} y2={ny} stroke="#1f2937" strokeWidth="4" strokeLinecap="round" />
      <circle cx={nx} cy={ny} r="5" fill="#1f2937" />
      <circle cx={cx} cy={cy} r="8" fill="#1f2937" />
      <text x={cx} y={cy - 34} textAnchor="middle" fontSize="46" fontWeight="800" fill="#111827">{score.toFixed(1)}</text>
      <text x={cx - R} y={cy + 22} textAnchor="middle" fontSize="11" fill="#9ca3af">0</text>
      <text x={cx + R} y={cy + 22} textAnchor="middle" fontSize="11" fill="#9ca3af">100</text>
      <text x={cx} y={cy + 34} textAnchor="middle" fontSize="15" fontWeight="700" fill={st.color}>{sig}</text>
    </svg>
  );
}

// 分项得分条
function FactorBars({ row, weights }: { row: Row; weights: Record<string, number> }) {
  const isBelow = row.dev_idx < 0;
  const items = [
    { key: 's_dev', name: '指数MA250偏离', w: weights['指数MA250偏离'] ?? 30, val: row.s_dev },
    { key: 's_days', name: isBelow ? '跌破年线时长' : '站上年线时长', w: weights['跌破时长'] ?? 15, val: row.s_days },
    { key: 's_share', name: '份额分位', w: weights['份额分位'] ?? 20, val: row.s_share },
    { key: 's_price', name: '价格分位', w: weights['价格分位'] ?? 20, val: row.s_price },
    { key: 's_sfm', name: '主动资金动能', w: weights['主动资金动能'] ?? 15, val: row.s_sfm },
  ];
  return (
    <div className="factors">
      {items.map(it => (
        <div className="factor" key={it.key}>
          <div className="factor-head">
            <span>{it.name} <em>权重{it.w}</em></span>
            <b>{it.val.toFixed(0)}</b>
          </div>
          <div className="bar"><div className="bar-fill" style={{ width: `${it.val}%` }} /></div>
        </div>
      ))}
    </div>
  );
}

// 近一年分数走势图（SVG 折线 + 价格），支持缩放/拖拽平移 + 悬停详情
function Trend({ rows }: { rows: Row[] }) {
  const [zoom, setZoom] = useState({ start: 0, end: 1 });
  const [hv, setHv] = useState<number | null>(null);
  const panRef = useRef<{ active: boolean; startX: number; startZoom: { start: number; end: number } }>({
    active: false, startX: 0, startZoom: { start: 0, end: 1 },
  });

  const n = rows.length;
  const i0 = Math.floor(n * zoom.start);
  const i1 = Math.max(i0 + 2, Math.ceil(n * zoom.end));
  const view = rows.slice(i0, i1);
  const m = view.length;
  const isZoomed = zoom.start > 0.002 || zoom.end < 0.998;

  // +/- 按钮缩放：固定右侧（最新数据）不动，只缩左侧
  const zoomBy = (factor: number) => {
    const oldRange = zoom.end - zoom.start;
    const newRange = Math.max(0.04, Math.min(1, oldRange * factor));
    let ns = zoom.end - newRange;
    ns = Math.max(0, ns);
    setZoom({ start: ns, end: zoom.end });
    setHv(null);
  };
  const zoomIn = () => zoomBy(1 / 1.25);
  const zoomOut = () => zoomBy(1.25);
  const canZoomIn = (zoom.end - zoom.start) > 0.05;
  const canZoomOut = (zoom.end - zoom.start) < 0.99;

  const W = 960, H = 300, padL = 42, padR = 46, padT = 20, padB = 34;
  const iw = W - padL - padR, ih = H - padT - padB;
  const x = (i: number) => padL + (i / Math.max(m - 1, 1)) * iw;
  const yS = (v: number) => padT + ih - (v / 100) * ih;
  const etfs = view.map(r => r.etf);
  const eMin = Math.min(...etfs), eMax = Math.max(...etfs);
  const yE = (v: number) => padT + ih - ((v - eMin) / (eMax - eMin || 1)) * ih;
  const eline = view.map((r, i) => `${i ? 'L' : 'M'} ${x(i).toFixed(1)} ${yE(r.etf).toFixed(1)}`).join(' ');
  const ticks = [0, 25, 50, 75, 100];
  const hr = hv === null ? null : view[hv];

  // 操作区间 + 打分曲线按区间分段着色
  const zones = computeZones(view.map(r => r.score), etfs, view.map(r => r.death_cross), view.map(r => r.dev_idx));
  const segs: { zone: Zone; d: string }[] = [];
  for (let i = 0; i < m; i++) {
    const pt = `${x(i).toFixed(1)} ${yS(view[i].score).toFixed(1)}`;
    if (segs.length && segs[segs.length - 1].zone === zones[i]) {
      segs[segs.length - 1].d += ` L ${pt}`;
    } else {
      const lead = i > 0 ? `M ${x(i - 1).toFixed(1)} ${yS(view[i - 1].score).toFixed(1)} L ` : 'M ';
      segs.push({ zone: zones[i], d: lead + pt });
    }
  }
  const hz = hr ? zones[hv!] : null;

  // 滚轮缩放：以鼠标位置为中心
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

  // 全局 mousemove/mouseup 拖拽平移（幂等绑定）
  useEffect(() => {
    const onMove = (e: globalThis.MouseEvent) => {
      if (!panRef.current.active) return;
      const svgEl = document.querySelector('.trend') as SVGSVGElement | null;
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
    const onUp = () => {
      if (panRef.current.active) {
        panRef.current.active = false;
        document.body.style.cursor = '';
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [iw, W]);

  const onMouseDown = (e: MouseEvent<SVGSVGElement>) => {
    if (!isZoomed) return;
    panRef.current = { active: true, startX: e.clientX, startZoom: { start: zoom.start, end: zoom.end } };
    document.body.style.cursor = 'grabbing';
  };

  const onMouseMove = (e: MouseEvent<SVGSVGElement>) => {
    if (panRef.current.active) return;
    setHv(hoverIndex(e, W, padL, iw, m));
  };

  // 重置：ZoomBar 拖拽或按钮都能触发
  const updateZoom = useCallback((s: number, e2: number) => {
    setZoom({ start: s, end: e2 });
    setHv(null);
  }, []);

  return (
    <div className="chart">
      <div className="zoom-tools">
        <span>{isZoomed ? `${m} 个 / 共 ${n} 个` : `全量 ${n} 个`}</span>
        <span style={{ flex: 1 }} />
        <button className="zoom-btn" onClick={zoomOut} disabled={!canZoomOut} title="缩小">−</button>
        <button className="zoom-btn" onClick={zoomIn} disabled={!canZoomIn} title="放大">+</button>
        {isZoomed && (
          <button className="zoom-reset" onClick={() => { setZoom({ start: 0, end: 1 }); setHv(null); }}>重置</button>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`}
        className={`trend ${isZoomed ? 'is-zoomed' : ''} ${panRef.current.active ? 'is-panning' : ''}`}
        onMouseMove={onMouseMove}
        onMouseLeave={() => { if (!panRef.current.active) setHv(null); }}
        onMouseDown={onMouseDown}
        onWheel={onWheel}
        onDoubleClick={() => { if (isZoomed) { setZoom({ start: 0, end: 1 }); setHv(null); } }}
      >
        {ticks.map(t => (
          <g key={t}>
            <line x1={padL} y1={yS(t)} x2={W - padR} y2={yS(t)} stroke="#eef1f5" />
            <text x={padL - 8} y={yS(t) + 4} textAnchor="end" fontSize="10" fill="#9ca3af">{t}</text>
          </g>
        ))}
        {[70, 60, 45, 35].map(t => (
          <line key={t} x1={padL} y1={yS(t)} x2={W - padR} y2={yS(t)} stroke="#cbd5e1" strokeDasharray="4 4" />
        ))}
        <path d={eline} fill="none" stroke="#94a3b8" strokeWidth="1.4" opacity="0.8" />
        {segs.map((s, i) => (
          <path key={i} d={s.d} fill="none" stroke={ZONE_META[s.zone].color} strokeWidth="2" strokeLinejoin="round" />
        ))}
        {view.map((r, i) => r.death_cross && (
          <circle key={i} cx={x(i)} cy={yS(r.score)} r="3" fill={ZONE_META[zones[i]].color} stroke="#fff" strokeWidth="1" />
        ))}
        {hr && !panRef.current.active && (
          <g>
            <line x1={x(hv!)} y1={padT} x2={x(hv!)} y2={padT + ih} stroke="#64748b" strokeDasharray="3 3" />
            <circle cx={x(hv!)} cy={yS(hr.score)} r="5" fill={hz ? ZONE_META[hz].color : '#dc2626'} stroke="#fff" strokeWidth="2" />
            <circle cx={x(hv!)} cy={yE(hr.etf)} r="4" fill="#94a3b8" stroke="#fff" strokeWidth="2" />
          </g>
        )}
        <text x={padL} y={H - 8} fontSize="10" fill="#9ca3af">{view[0]?.date}</text>
        <text x={W - padR} y={H - 8} textAnchor="end" fontSize="10" fill="#9ca3af">{view[m - 1]?.date}</text>
        <text x={W - padR + 6} y={padT + 6} fontSize="10" fill="#94a3b8">ETF价格</text>
      </svg>
      <ZoomBar
        start={zoom.start} end={zoom.end} onChange={updateZoom}
        fullStart={rows[0]?.date} fullEnd={rows[n - 1]?.date}
        winStart={view[0]?.date} winEnd={view[m - 1]?.date}
      />
      {hr && (
        <Tip left={x(hv!) / W * 100}>
          <div className="tip-date">{hr.date}</div>
          {hz && <div className="tip-line"><span>操作区间</span><b style={{ color: ZONE_META[hz].color }}>{ZONE_META[hz].label}</b></div>}
          <div className="tip-line"><span>综合分数</span><b>{hr.score.toFixed(1)} · {gradeOf(hr.score)}</b></div>
          <div className="tip-line"><span>ETF收盘</span><b>{hr.etf.toFixed(3)}</b></div>
          <div className="tip-line"><span>场内份额</span><b>{hr.share.toFixed(2)}亿</b></div>
          <div className="tip-line"><span>指数偏离MA250</span><b>{(hr.dev_idx * 100).toFixed(1)}%</b></div>
          <div className="tip-line"><span>年线状态</span><b>{(() => {
            const isB = hr.dev_idx < 0;
            const days = isB ? hr.below_days : hr.above_days;
            const since = view[Math.max(0, hv! - days + 1)]?.date;
            return (isB ? '跌破' : '站上') + `年线 ${days}天${since ? ` · 起于 ${since}` : ''}`;
          })()}</b></div>
          {hr.death_cross && <div className="tip-death">● 死叉</div>}
        </Tip>
      )}
    </div>
  );
}

// 场内份额走势图（份额实线 + ETF价格虚线对比），支持缩放/拖拽平移 + 悬停详情
function ShareChart({ rows }: { rows: Row[] }) {
  // 份额T+1公布：截断末尾估分行，图只画到最近实际更新的份额日期
  let end = rows.length;
  while (end > 0 && rows[end - 1].share_estimated) end--;
  const src = rows.slice(0, end);
  const [zoom, setZoom] = useState({ start: 0, end: 1 });
  const [hv, setHv] = useState<number | null>(null);
  const panRef = useRef<{ active: boolean; startX: number; startZoom: { start: number; end: number } }>({
    active: false, startX: 0, startZoom: { start: 0, end: 1 },
  });

  const n = src.length;
  const i0 = Math.floor(n * zoom.start);
  const i1 = Math.max(i0 + 2, Math.ceil(n * zoom.end));
  const view = src.slice(i0, i1);
  const m = view.length;
  const isZoomed = zoom.start > 0.002 || zoom.end < 0.998;

  const zoomBy = (factor: number) => {
    const oldRange = zoom.end - zoom.start;
    const newRange = Math.max(0.04, Math.min(1, oldRange * factor));
    const center = (zoom.start + zoom.end) / 2;
    let ns = Math.max(0, Math.min(1 - newRange, center - newRange / 2));
    if (ns + newRange > 1) { ns = 1 - newRange; }
    setZoom({ start: ns, end: ns + newRange });
    setHv(null);
  };
  const zoomIn = () => zoomBy(1 / 1.25);
  const zoomOut = () => zoomBy(1.25);
  const canZoomIn = (zoom.end - zoom.start) > 0.05;
  const canZoomOut = (zoom.end - zoom.start) < 0.99;

  const W = 960, H = 240, padL = 46, padR = 46, padT = 18, padB = 30;
  const iw = W - padL - padR, ih = H - padT - padB;
  const x = (i: number) => padL + (i / Math.max(m - 1, 1)) * iw;
  const shares = view.map(r => r.share);
  const sMin = Math.min(...shares), sMax = Math.max(...shares);
  const yS = (v: number) => padT + ih - ((v - sMin) / (sMax - sMin || 1)) * ih;
  const etfs = view.map(r => r.etf);
  const eMin = Math.min(...etfs), eMax = Math.max(...etfs);
  const yE = (v: number) => padT + ih - ((v - eMin) / (eMax - eMin || 1)) * ih;
  const line = view.map((r, i) => `${i ? 'L' : 'M'} ${x(i).toFixed(1)} ${yS(r.share).toFixed(1)}`).join(' ');
  const eline = view.map((r, i) => `${i ? 'L' : 'M'} ${x(i).toFixed(1)} ${yE(r.etf).toFixed(1)}`).join(' ');
  const area = line + ` L ${x(m - 1)} ${padT + ih} L ${x(0)} ${padT + ih} Z`;
  const hr = hv === null ? null : view[hv];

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
      const svgEl = document.querySelector('.share') as SVGSVGElement | null;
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
    const onUp = () => {
      if (panRef.current.active) { panRef.current.active = false; document.body.style.cursor = ''; }
    };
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
    <div className="chart">
      <div className="zoom-tools">
        <span>{isZoomed ? `${m} 个 / 共 ${n} 个` : `全量 ${n} 个`}</span>
        <span style={{ flex: 1 }} />
        <button className="zoom-btn" onClick={zoomOut} disabled={!canZoomOut} title="缩小">−</button>
        <button className="zoom-btn" onClick={zoomIn} disabled={!canZoomIn} title="放大">+</button>
        {isZoomed && (
          <button className="zoom-reset" onClick={() => { setZoom({ start: 0, end: 1 }); setHv(null); }}>重置</button>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`}
        className={`share ${isZoomed ? 'is-zoomed' : ''} ${panRef.current.active ? 'is-panning' : ''}`}
        onMouseMove={e => { if (!panRef.current.active) setHv(hoverIndex(e, W, padL, iw, m)); }}
        onMouseLeave={() => { if (!panRef.current.active) setHv(null); }}
        onMouseDown={onMouseDown}
        onWheel={onWheel}
        onDoubleClick={() => { if (isZoomed) { setZoom({ start: 0, end: 1 }); setHv(null); } }}
      >
        <defs>
          <linearGradient id="shareArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2563eb" stopOpacity="0.2" />
            <stop offset="100%" stopColor="#2563eb" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 1, 2, 3].map(i => {
          const v = sMin + (sMax - sMin) * i / 3;
          return (
            <g key={i}>
              <line x1={padL} y1={yS(v)} x2={W - padR} y2={yS(v)} stroke="#eef1f5" />
              <text x={padL - 6} y={yS(v) + 3} textAnchor="end" fontSize="9" fill="#9ca3af">{v.toFixed(1)}</text>
            </g>
          );
        })}
        <path d={area} fill="url(#shareArea)" />
        <path d={eline} fill="none" stroke="#94a3b8" strokeWidth="1.3" strokeDasharray="4 4" opacity="0.8" />
        <path d={line} fill="none" stroke="#2563eb" strokeWidth="2" />
        {hr && !panRef.current.active && (
          <g>
            <line x1={x(hv!)} y1={padT} x2={x(hv!)} y2={padT + ih} stroke="#64748b" strokeDasharray="3 3" />
            <circle cx={x(hv!)} cy={yS(hr.share)} r="5" fill="#2563eb" stroke="#fff" strokeWidth="2" />
          </g>
        )}
        <text x={padL} y={H - 8} fontSize="10" fill="#9ca3af">{view[0]?.date}</text>
        <text x={W - padR} y={H - 8} textAnchor="end" fontSize="10" fill="#9ca3af">{view[m - 1]?.date}</text>
        <text x={padL + 6} y={padT + 8} fontSize="10" fill="#2563eb">场内份额(亿)</text>
        <text x={W - padR - 6} y={padT + 8} textAnchor="end" fontSize="10" fill="#94a3b8">ETF价格(右轴)</text>
      </svg>
      <ZoomBar
        start={zoom.start} end={zoom.end} onChange={updateZoom}
        fullStart={rows[0]?.date} fullEnd={rows[n - 1]?.date}
        winStart={view[0]?.date} winEnd={view[m - 1]?.date}
      />
      {hr && (
        <Tip left={x(hv!) / W * 100}>
          <div className="tip-date">{hr.date}</div>
          <div className="tip-line"><span>场内份额</span><b>{hr.share.toFixed(2)}亿份</b></div>
          <div className="tip-line"><span>ETF收盘</span><b>{hr.etf.toFixed(3)}</b></div>
          <div className="tip-line"><span>综合分数</span><b>{hr.score.toFixed(1)}</b></div>
        </Tip>
      )}
    </div>
  );
}

export default function Home() {
  const [data, setData] = useState<Payload | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    fetch('./data/score.json').then(r => {
      if (!r.ok) throw new Error('数据未找到');
      return r.json();
    }).then(setData).catch(e => setErr(String(e)));
  }, []);

  if (err) return <main className="wrap"><p className="err">加载失败：{err}<br />请先运行数据更新脚本。</p></main>;
  if (!data) return <main className="wrap"><p className="loading">加载打分数据…</p></main>;

  const { latest, history, kline, weights, updated } = data;
  const sig = gradeOf(latest.score);
  const st = SIGNAL_STYLE[sig];
  // 年线状态起始日期：curDays=从最新往前数的天数
  const isBelow = latest.dev_idx < 0;
  const curDays = isBelow ? latest.below_days : latest.above_days;
  const sinceDate = curDays > 0
    ? history[Math.max(0, history.length - curDays)]?.date ?? null
    : null;
  // 区间分布：与 Trend 曲线同源（computeZones 三区间），避免柱状与曲线口径不一致
  const zoneList = computeZones(
    history.map(r => r.score),
    history.map(r => r.etf),
    history.map(r => r.death_cross),
    history.map(r => r.dev_idx),
  );
  const zoneCount: Record<string, number> = { buy: 0, sell: 0, watch: 0 };
  for (const z of zoneList) zoneCount[z]++;
  const total = zoneList.length;

  return (
    <main className="wrap">
      <header>
        <div>
          <h1>上国红利 · 投资打分</h1>
          <p className="sub">
            510720 国泰上证国有企业红利ETF　·　数据截至 {updated}
            {latest.share_estimated
              ? <span className="est-tag" title={`当日份额尚未公布，本日打分采用 ${latest.share_date ?? '上一交易日'} 的份额数据`}>份额截至 {latest.share_date ?? '上一交易日'}（未更新）</span>
              : <span className="ok-tag" title="当日份额已更新">份额已更新 {latest.share_date ?? updated}</span>}
          </p>
        </div>
        <div className="sig-badge" style={{ color: st.color, background: st.bg }}>
          {sig}
        </div>
      </header>

      <section className="top-grid">
        <div className="card gauge-card">
          <Gauge score={latest.score} />
          <p className="advice" style={{ color: st.color }}>{st.desc}</p>
        </div>
        <div className="card">
          <h2>因子分项得分</h2>
          <FactorBars row={latest} weights={weights} />
          <div className="metrics">
            <div><span>指数偏离MA250</span><b>{(latest.dev_idx * 100).toFixed(1)}%</b></div>
            <div><span>{isBelow ? '跌破年线' : '站上年线'}</span><b>{curDays}天</b></div>
            {sinceDate && <div><span>起始日期</span><b>{sinceDate}</b></div>}
            <div><span>份额分位</span><b>{(latest.share_pct * 100).toFixed(0)}%</b></div>
            <div><span>价格分位</span><b>{(latest.price_pct * 100).toFixed(0)}%</b></div>
            <div><span>ETF现价</span><b>{latest.etf.toFixed(3)}</b></div>
            <div><span>场内份额{latest.share_estimated && latest.share_date ? `（${latest.share_date}）` : ''}</span><b>{latest.share.toFixed(1)}亿</b></div>
          </div>
        </div>
      </section>

      <section className="card">
        <h2>近一年打分走势 <span className="legend">
          <i className="line-chip" style={{ background: ZONE_META.buy.color }} />买入区
          <i className="line-chip" style={{ background: ZONE_META.sell.color }} />卖出区
          <i className="line-chip" style={{ background: ZONE_META.watch.color }} />观望区
          <i className="dot gray" />ETF价格
        </span></h2>
        <Trend rows={history} />
        <p className="hint">综合分数曲线按所处区间变色；鼠标移至图上可查看当日详情与区间。</p>
        <div className="death-note">
          <b>区间与死叉规则</b>
          <p><b>买入区（红）</b>：综合分数 ≥ 60（与"买入"档一致），且场内份额达 26 亿份买入线。份额不足（T+1 确认）时份额因子归零，并将总分封顶到 57——即使其他因子偏高也不得进入买入区（避免 11/06、11/13、10/23 这类份额不足的假买入）。</p>
          <p><b>卖出区（绿）</b>：标注在有效死叉日<b>前后各 2 天</b>。需指数日线高于 MA250 约 5% 并出现死叉；若死叉日分数已处高抛档（≤35，打分引擎已判定卖出），直接标卖出、不受"卖出后锁定"限制（如 9/7）。分数不高的死叉须先有买入、且卖出后锁定至下次新买入；死叉后 ≤5 个交易日内又金叉且价格相近（±1%）视为假死叉噪声，延后到下次有效死叉。</p>
          <p><b>观望区（灰）</b>：离开卖出区后、到下一次买入区前的中间状态（已删除原「减仓区」）。</p>
          <p><b>死叉</b>指 ETF 收盘价 MA5 由上向下穿越 MA10（前一日 MA5 ≥ MA10、当日 MA5 &lt; MA10），反映短期动能转弱。在打分模型中，当<b>场内份额分位 &lt; 30%</b>、<b>指数偏离 MA250 &gt; 5%</b> 且<b>出现死叉</b>三者同时满足时，综合分×0.5 强制压低，作为「高抛」信号。</p>
        </div>
      </section>

      <section className="card">
        <h2>上国红利 K线图 <span className="legend"><i className="dot red" />上涨 <i className="dot green" />下跌</span></h2>
        {kline && kline.etf?.length > 1 ? <KLineChart data={kline} /> : <p className="empty">暂无K线数据</p>}
        <p className="hint">可切换 ETF/指数、日/周/月线与 MACD/KDJ 副图；鼠标移至图上可查看当日 OHLC、均线与指标数值</p>
      </section>

      <section className="card">
        <h2>场内份额走势 <span className="legend"><i className="dot blue" />场内份额 <i className="dot gray" />ETF价格</span></h2>
        <ShareChart rows={history} />
        <p className="hint">份额为 ETF 场内份额（亿份），虚线为 ETF 收盘价叠图；鼠标移至图上可查看当日详情</p>
      </section>

      <section className="card">
        <h2>近一年信号分布</h2>
        <div className="dist">
          {(['buy', 'sell', 'watch'] as const).map(z => (
            <div className="dist-item" key={z}>
              <div className="dist-bar" style={{ background: ZONE_META[z].color, height: `${Math.max(6, zoneCount[z] / Math.max(1, total) * 100)}%` }} />
              <span>{zoneCount[z]}</span>
              <em style={{ color: ZONE_META[z].color }}>{ZONE_META[z].label}</em>
            </div>
          ))}
        </div>
        <p className="hint">柱状按买入/卖出/观望三区间统计，与上方打分走势曲线着色同源</p>
      </section>

      <footer>
        打分规则：分数越高越适合买入，越低越适合高抛。综合指数MA250偏离(30)、跌破时长(15)、
        份额分位(20)、价格分位(20)、主动资金动能(15)五个维度；当份额低位+指数高位+出现死叉时强制压低总分。
        本看板仅供量化研究参考，不构成投资建议。
      </footer>
    </main>
  );
}
