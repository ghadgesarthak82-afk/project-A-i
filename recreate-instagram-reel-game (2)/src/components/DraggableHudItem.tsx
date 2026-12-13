import React, { useRef } from 'react';
import { GripHorizontal } from 'lucide-react';
import { HudWidgetId } from '../game/types';

interface DraggableHudItemProps {
  id: HudWidgetId;
  label: string;
  editing: boolean;
  offset?: { x: number; y: number };
  onMove: (id: HudWidgetId, next: { x: number; y: number }) => void;
  className?: string;
  children: React.ReactNode;
}

/**
 * Wraps any HUD panel so players can reposition controls freely in "Move HUD" mode
 * without affecting touch or mouse latency during normal driving.
 */
export const DraggableHudItem: React.FC<DraggableHudItemProps> = ({
  id,
  label,
  editing,
  offset,
  onMove,
  className = '',
  children,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    pointerId: number | null;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  }>({
    pointerId: null,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
    minX: -999,
    maxX: 999,
    minY: -999,
    maxY: 999,
  });

  const ox = offset?.x ?? 0;
  const oy = offset?.y ?? 0;

  const handleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!editing) return;
    e.stopPropagation();
    e.preventDefault();
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    // Base (un-offset) screen coordinates so we can clamp cleanly within the viewport
    const baseLeft = rect.left - ox;
    const baseTop = rect.top - oy;
    const pad = 6;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: ox,
      origY: oy,
      minX: pad - baseLeft,
      maxX: window.innerWidth - pad - rect.width - baseLeft,
      minY: pad - baseTop,
      maxY: window.innerHeight - pad - rect.height - baseTop,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!editing || d.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const nx = Math.max(d.minX, Math.min(d.maxX, d.origX + (e.clientX - d.startX)));
    const ny = Math.max(d.minY, Math.min(d.maxY, d.origY + (e.clientY - d.startY)));
    onMove(id, { x: Math.round(nx), y: Math.round(ny) });
  };

  const handleUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current.pointerId !== e.pointerId) return;
    e.stopPropagation();
    dragRef.current.pointerId = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  return (
    <div
      ref={wrapRef}
      style={{ transform: ox !== 0 || oy !== 0 ? `translate3d(${ox}px, ${oy}px, 0)` : undefined }}
      className={`relative ${className}`}
    >
      <div className={editing ? 'pointer-events-none opacity-95' : undefined}>{children}</div>
      {editing && (
        <div
          onPointerDown={handleDown}
          onPointerMove={handleMove}
          onPointerUp={handleUp}
          onPointerCancel={handleUp}
          onLostPointerCapture={handleUp}
          className="absolute -inset-1.5 z-50 rounded-2xl border-2 border-dashed border-sky-400/90 bg-sky-500/12 hover:bg-sky-500/20 cursor-move pointer-events-auto flex items-start justify-center touch-none shadow-[0_0_16px_rgba(56,189,248,0.28)]"
          title={`Drag to reposition ${label}`}
          aria-label={`Move ${label}`}
        >
          <span className="mt-1 px-2 py-0.5 rounded-full bg-neutral-950/90 border border-sky-400/60 text-[9px] font-extrabold uppercase tracking-wider text-sky-200 flex items-center gap-1 shadow">
            <GripHorizontal className="w-3 h-3 text-sky-400" />
            {label}
          </span>
        </div>
      )}
    </div>
  );
};
