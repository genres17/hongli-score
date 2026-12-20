'use client';

import { useCallback, useEffect, useRef } from 'react';

type Props = {
  start: number;
  end: number;
  onChange: (start: number, end: number) => void;
  fullStart?: string;
  fullEnd?: string;
  winStart?: string;
  winEnd?: string;
};

const MIN = 0.08;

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
        let s = p - (d.originX - (d.originS + d.originE) / 2);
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

  // 点击 overview 空白处 → 窗口中心跳到点击位置
  const onOverviewClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).classList.contains('zoom-window')) return;
    if ((e.target as HTMLElement).dataset.handle) return;
    const p = toFrac(e.clientX);
    const w = end - start;
    let s = p - w / 2;
    s = Math.max(0, Math.min(1 - w, s));
    onChange(s, s + w);
  };

  return (
    <div className="zoom-bar" ref={ref} onClick={onOverviewClick}>
      <div className="zoom-overview" />
      <div className="zoom-window"
        style={{ left: winL, width: winW }}
        onMouseDown={e => {
          if ((e.target as HTMLElement).dataset.handle) return;
          e.stopPropagation();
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
