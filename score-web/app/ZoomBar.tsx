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
  const dragRef = useRef<{
    type: 'move' | 'L' | 'R';
    originX: number;
    originS: number;
    originE: number;
    pointerId?: number;
  } | null>(null);

  const toFrac = useCallback((clientX: number) => {
    const el = ref.current;
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width));
  }, []);

  const handleMove = useCallback((clientX: number) => {
    const d = dragRef.current;
    if (!d) return;
    const p = toFrac(clientX);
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
  }, [onChange, toFrac]);

  // 统一 pointer events（鼠标 + 触摸 + 笔）
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (dragRef.current?.pointerId !== e.pointerId) return;
      handleMove(e.clientX);
      e.preventDefault();
    };
    const onUp = (e: PointerEvent) => {
      if (dragRef.current?.pointerId !== e.pointerId) return;
      dragRef.current = null;
      document.body.style.cursor = '';
    };
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [handleMove]);

  const W = end - start;
  const winL = `${start * 100}%`;
  const winW = `${W * 100}%`;

  const onOverviewClick = (e: React.MouseEvent | React.PointerEvent) => {
    const t = e.target as HTMLElement;
    if (t.classList.contains('zoom-window')) return;
    if (t.dataset.handle) return;
    const p = toFrac(e.clientX);
    const w = end - start;
    let s = p - w / 2;
    s = Math.max(0, Math.min(1 - w, s));
    onChange(s, s + w);
  };

  const startDrag = (type: 'move' | 'L' | 'R', clientX: number, pointerId?: number) => {
    dragRef.current = { type, originX: clientX, originS: start, originE: end, pointerId };
  };

  return (
    <div
      className="zoom-bar"
      ref={ref}
      onClick={onOverviewClick}
      onPointerDown={e => {
        // 只有点击 overview 空白区域才走跳转
        const t = e.target as HTMLElement;
        if (t.classList.contains('zoom-overview') && !t.classList.contains('zoom-window') && !t.dataset.handle) {
          onOverviewClick(e);
        }
      }}
    >
      <div className="zoom-overview" />
      <div
        className="zoom-window"
        style={{ left: winL, width: winW }}
        onPointerDown={e => {
          const t = e.target as HTMLElement;
          if (t.dataset.handle) return;
          e.stopPropagation();
          startDrag('move', e.clientX, e.pointerId);
          document.body.style.cursor = 'grabbing';
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        }}
      >
        <span className="zoom-label">{winStart} → {winEnd}</span>
        <span
          className="zoom-handle"
          data-handle="L"
          onPointerDown={e => {
            e.stopPropagation();
            e.preventDefault();
            startDrag('L', e.clientX, e.pointerId);
            (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
          }}
        />
        <span
          className="zoom-handle"
          data-handle="R"
          onPointerDown={e => {
            e.stopPropagation();
            e.preventDefault();
            startDrag('R', e.clientX, e.pointerId);
            (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
          }}
        />
      </div>
      <span className="zoom-edge-left">{fullStart}</span>
      <span className="zoom-edge-right">{fullEnd}</span>
    </div>
  );
}
