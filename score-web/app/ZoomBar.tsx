'use client';

import { useCallback, useEffect, useRef } from 'react';

type Props = {
  /** 当前可视窗口比例区间 [0~1, 0~1] */
  start: number;
  end: number;
  /** 变更回调（start, end） */
  onChange: (start: number, end: number) => void;
  /** 全量首尾日期（overview 两侧标签） */
  fullStart?: string;
  fullEnd?: string;
  /** 当前窗口首尾日期（window 上方标签，可选） */
  winStart?: string;
  winEnd?: string;
};

const MIN = 0.08; // 最小窗口宽度（比例）

export default function ZoomBar({ start, end, onChange, fullStart, fullEnd, winStart, winEnd }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ type: 'move' | 'L' | 'R'; originX: number; originS: number; originE: number } | null>(null);

  const toFrac = useCallback((clientX: number) => {
    const el = ref.current;
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width));
  }, []);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const p = toFrac(e.clientX);
      if (d.type === 'move') {
        const w = d.originE - d.originS;
        let s = p - (d.originX - 0.5); // 以中点为基准
        s = Math.max(0, Math.min(1 - w, s));
        onChange(s, s + w);
      } else if (d.type === 'L') {
        const s = Math.max(0, Math.min(d.originE - MIN, p));
        onChange(s, d.originE);
      } else {
        const e2 = Math.min(1, Math.max(d.originS + MIN, p));
        onChange(d.originS, e2);
      }
    };
    const onUp = () => { dragRef.current = null; document.body.style.cursor = ''; };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [onChange, toFrac]);

  const W = end - start;
  const winL = `${start * 100}%`;
  const winW = `${W * 100}%`;

  return (
    <div className="zoom-bar" ref={ref}>
      <div className="zoom-overview" />
      <div className="zoom-window"
        style={{ left: winL, width: winW }}
        onMouseDown={e => {
          if ((e.target as HTMLElement).dataset.handle) return;
          dragRef.current = { type: 'move', originX: e.clientX, originS: start, originE: end };
          document.body.style.cursor = 'grabbing';
        }}>
        <span className="zoom-label">{winStart} → {winEnd}</span>
        <span className="zoom-handle" data-handle="L"
          onMouseDown={e => { e.stopPropagation(); dragRef.current = { type: 'L', originX: e.clientX, originS: start, originE: end }; document.body.style.cursor = 'ew-resize'; }} />
        <span className="zoom-handle" data-handle="R"
          onMouseDown={e => { e.stopPropagation(); dragRef.current = { type: 'R', originX: e.clientX, originS: start, originE: end }; document.body.style.cursor = 'ew-resize'; }} />
      </div>
      <span className="zoom-edge-left">{fullStart}</span>
      <span className="zoom-edge-right">{fullEnd}</span>
    </div>
  );
}
