import React, { useRef, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { Gear } from '../game/types';

interface HShifterProps {
  gear: Gear;
  engineRunning: boolean;
  cranking: boolean;
  stalled: boolean;
  handbrake: boolean;
  handbrakeDrag?: boolean;
  grindFlash: boolean;
  onStartStop: () => void;
  onToggleHandbrake: () => void;
  onRequestGear: (target: Gear) => boolean;
}

/**
 * Custom dog-leg / sequential-column 6-speed + Reverse H-gate:
 *   Top row:    R    2    4    6
 *   Neutral:    -----+----+-----
 *   Bottom row: 1    3    5
 */
const COL_X = [0.16, 0.39, 0.62, 0.84];
const ROW_TOP = 0.27;
const ROW_MID = 0.52;
const ROW_BOT = 0.77;

const GEAR_POS: Record<Gear, { x: number; y: number }> = {
  R: { x: COL_X[0], y: ROW_TOP },
  '1': { x: COL_X[0], y: ROW_BOT },
  '2': { x: COL_X[1], y: ROW_TOP },
  '3': { x: COL_X[1], y: ROW_BOT },
  '4': { x: COL_X[2], y: ROW_TOP },
  '5': { x: COL_X[2], y: ROW_BOT },
  '6': { x: COL_X[3], y: ROW_TOP },
  N: { x: COL_X[1], y: ROW_MID },
};

const SLOT_LABELS: { gear: Exclude<Gear, 'N'>; labelX: number; labelY: number }[] = [
  { gear: 'R', labelX: COL_X[0], labelY: 0.1 },
  { gear: '2', labelX: COL_X[1], labelY: 0.1 },
  { gear: '4', labelX: COL_X[2], labelY: 0.1 },
  { gear: '6', labelX: COL_X[3], labelY: 0.1 },
  { gear: '1', labelX: COL_X[0], labelY: 0.92 },
  { gear: '3', labelX: COL_X[1], labelY: 0.92 },
  { gear: '5', labelX: COL_X[2], labelY: 0.92 },
];

export const HShifter: React.FC<HShifterProps> = ({
  gear,
  engineRunning,
  cranking,
  stalled,
  handbrake,
  handbrakeDrag = false,
  grindFlash,
  onStartStop,
  onToggleHandbrake,
  onRequestGear,
}) => {
  const gateRef = useRef<HTMLDivElement>(null);
  const activePointerRef = useRef<number | null>(null);
  const dragStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const didDragMoveRef = useRef(false);

  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [localGrindShake, setLocalGrindShake] = useState(false);

  const triggerShake = () => {
    setLocalGrindShake(false);
    requestAnimationFrame(() => setLocalGrindShake(true));
    setTimeout(() => setLocalGrindShake(false), 320);
  };

  const snapToHGate = (
    nx: number,
    ny: number,
    prev: { x: number; y: number }
  ): { x: number; y: number } => {
    const clampedX = Math.max(COL_X[0], Math.min(COL_X[3], nx));
    let clampedY = Math.max(ROW_TOP, Math.min(ROW_BOT, ny));

    const nearNeutral =
      Math.abs(prev.y - ROW_MID) < 0.12 || Math.abs(clampedY - ROW_MID) < 0.12;

    if (!nearNeutral) {
      let bestCol = COL_X[0];
      let minDist = Infinity;
      for (const cx of COL_X) {
        const d = Math.abs(prev.x - cx);
        if (d < minDist) {
          minDist = d;
          bestCol = cx;
        }
      }
      // 6th gear column (COL_X[3]) only extends UP from the neutral rail!
      if (bestCol === COL_X[3] && clampedY > ROW_MID) clampedY = ROW_MID;
      return { x: bestCol, y: clampedY };
    }

    let nearestCol = COL_X[1];
    let colDist = Infinity;
    for (const cx of COL_X) {
      const d = Math.abs(clampedX - cx);
      if (d < colDist) {
        colDist = d;
        nearestCol = cx;
      }
    }

    if (colDist < 0.095 && Math.abs(clampedY - ROW_MID) > 0.075) {
      if (nearestCol === COL_X[3] && clampedY > ROW_MID) {
        return { x: clampedX, y: ROW_MID };
      }
      return { x: nearestCol, y: clampedY };
    }

    return { x: clampedX, y: ROW_MID };
  };

  const getGateNormalized = (clientX: number, clientY: number) => {
    const rect = gateRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0.5, y: 0.5 };
    return {
      x: (clientX - rect.left) / rect.width,
      y: (clientY - rect.top) / rect.height,
    };
  };

  const resolveSlotFromPos = (pos: { x: number; y: number }): Gear | null => {
    if (pos.y <= ROW_TOP + 0.13) {
      if (Math.abs(pos.x - COL_X[0]) < 0.115) return 'R';
      if (Math.abs(pos.x - COL_X[1]) < 0.115) return '2';
      if (Math.abs(pos.x - COL_X[2]) < 0.115) return '4';
      if (Math.abs(pos.x - COL_X[3]) < 0.115) return '6';
    }
    if (pos.y >= ROW_BOT - 0.13) {
      if (Math.abs(pos.x - COL_X[0]) < 0.115) return '1';
      if (Math.abs(pos.x - COL_X[1]) < 0.115) return '3';
      if (Math.abs(pos.x - COL_X[2]) < 0.115) return '5';
    }
    if (Math.abs(pos.y - ROW_MID) < 0.14) {
      return 'N';
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (activePointerRef.current !== null) return;
    activePointerRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    const n = getGateNormalized(e.clientX, e.clientY);
    dragStartPosRef.current = n;
    didDragMoveRef.current = false;

    const currentPos = GEAR_POS[gear];
    if (Math.hypot(n.x - currentPos.x, n.y - currentPos.y) < 0.22) {
      setDragPos(currentPos);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerRef.current !== e.pointerId) return;
    e.stopPropagation();

    const n = getGateNormalized(e.clientX, e.clientY);
    if (dragStartPosRef.current) {
      if (Math.hypot(n.x - dragStartPosRef.current.x, n.y - dragStartPosRef.current.y) > 0.06) {
        didDragMoveRef.current = true;
      }
    }

    const basePos = dragPos ?? GEAR_POS[gear];
    const snapped = snapToHGate(n.x, n.y, basePos);
    setDragPos(snapped);

    if (gear !== 'N' && Math.abs(snapped.y - ROW_MID) < 0.075 && didDragMoveRef.current) {
      const ok = onRequestGear('N');
      if (!ok) {
        setDragPos(GEAR_POS[gear]);
        triggerShake();
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerRef.current !== e.pointerId) return;
    e.stopPropagation();
    activePointerRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    const n = getGateNormalized(e.clientX, e.clientY);

    if (!didDragMoveRef.current) {
      let target: Gear = 'N';
      if (n.x >= 0.73) {
        target = n.y <= 0.62 ? '6' : 'N';
      } else if (n.y < 0.41) {
        target = n.x < 0.275 ? 'R' : n.x < 0.505 ? '2' : '4';
      } else if (n.y > 0.62) {
        target = n.x < 0.275 ? '1' : n.x < 0.505 ? '3' : '5';
      } else {
        target = 'N';
      }
      const ok = onRequestGear(target);
      if (!ok) triggerShake();
      setDragPos(null);
      return;
    }

    const finalPos = dragPos ?? n;
    const target = resolveSlotFromPos(finalPos);
    if (target && target !== gear) {
      const ok = onRequestGear(target);
      if (!ok) triggerShake();
    }
    setDragPos(null);
  };

  const knobPos = dragPos ?? GEAR_POS[gear];
  const isShaking = grindFlash || localGrindShake;
  const needsStart = !engineRunning && !cranking;

  return (
    <div className="flex flex-col items-end gap-2 pointer-events-auto">
      {/* Top Row: START + (P) Parking Brake Buttons */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            onStartStop();
          }}
          className={`hud-panel h-9 px-3 sm:px-3.5 rounded-xl flex items-center gap-1.5 text-xs font-bold tracking-wider transition-all active:scale-95 cursor-pointer ${
            needsStart
              ? 'border-amber-400/80 text-amber-300 animate-start-pulse'
              : cranking
                ? 'border-amber-300 bg-amber-500/25 text-amber-200'
                : 'border-emerald-400/45 text-white hover:border-white/30'
          }`}
          title="Start / Stop Engine (E)"
        >
          <KeyRound className={`w-3.5 h-3.5 ${engineRunning ? 'text-emerald-400' : 'text-amber-400'}`} />
          <span>{cranking ? 'CRANK' : 'START'}</span>
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              stalled
                ? 'bg-red-500 animate-ping'
                : engineRunning
                  ? 'bg-emerald-400 shadow-[0_0_6px_#34d399]'
                  : 'bg-slate-500'
            }`}
          />
        </button>

        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            onToggleHandbrake();
          }}
          className={`hud-panel h-9 w-14 sm:w-16 rounded-xl flex items-center justify-center text-xs font-extrabold tracking-wide transition-all active:scale-95 cursor-pointer ${
            handbrakeDrag
              ? 'border-red-400 bg-red-600/55 text-white animate-pulse shadow-[0_0_18px_rgba(239,68,68,0.85)]'
              : handbrake
                ? 'border-red-500/85 bg-red-600/30 text-red-300 shadow-[0_0_12px_rgba(239,68,68,0.4)]'
                : 'text-slate-300 hover:text-white hover:border-white/25'
          }`}
          title="Parking Brake / Handbrake (Space or P)"
        >
          (P)
        </button>
      </div>

      {/* CNC Brushed-Gate H-Pattern Shifter: R-1 | 2-3 | 4-5 | 6 */}
      <div
        ref={gateRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onLostPointerCapture={handlePointerUp}
        className={`hud-panel hud-carbon relative w-[188px] h-[128px] sm:w-[214px] sm:h-[142px] rounded-2xl overflow-hidden cursor-grab active:cursor-grabbing transition-colors border border-white/18 touch-none ${
          isShaking ? 'animate-grind border-red-500/80 bg-red-950/55' : ''
        }`}
        aria-label="H-pattern manual gear shifter (R/1, 2/3, 4/5, 6)"
      >
        {/* Recessed corner hex bolts */}
        <span className="absolute top-1.5 left-1.5 w-1.5 h-1.5 rounded-full bg-slate-500/50 pointer-events-none" />
        <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-slate-500/50 pointer-events-none" />
        <span className="absolute bottom-1.5 left-1.5 w-1.5 h-1.5 rounded-full bg-slate-500/50 pointer-events-none" />
        <span className="absolute bottom-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-slate-500/50 pointer-events-none" />

        {/* Recessed H-Gate SVG channels: R/1 | 2/3 | 4/5 | 6-up */}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 w-full h-full pointer-events-none">
          <g stroke="rgba(255,255,255,0.1)" strokeWidth="8.5" strokeLinecap="round">
            <line x1="16" y1="27" x2="16" y2="77" />
            <line x1="39" y1="27" x2="39" y2="77" />
            <line x1="62" y1="27" x2="62" y2="77" />
            <line x1="84" y1="27" x2="84" y2="52" />
            <line x1="16" y1="52" x2="84" y2="52" />
          </g>
          <g stroke="rgba(5,8,13,0.94)" strokeWidth="5.4" strokeLinecap="round">
            <line x1="16" y1="27" x2="16" y2="77" />
            <line x1="39" y1="27" x2="39" y2="77" />
            <line x1="62" y1="27" x2="62" y2="77" />
            <line x1="84" y1="27" x2="84" y2="52" />
            <line x1="16" y1="52" x2="84" y2="52" />
          </g>
          {gear !== 'N' && (
            <line
              x1={GEAR_POS[gear].x * 100}
              y1="52"
              x2={GEAR_POS[gear].x * 100}
              y2={GEAR_POS[gear].y * 100}
              stroke={gear === 'R' ? 'rgba(239,68,68,0.7)' : 'rgba(56,189,248,0.68)'}
              strokeWidth="3.0"
              strokeLinecap="round"
            />
          )}
        </svg>

        {/* Crisp non-overlapping Gear Gate Labels: Top R 2 4 6 | Bottom 1 3 5 */}
        {SLOT_LABELS.map((slot) => {
          const active = gear === slot.gear;
          return (
            <span
              key={slot.gear}
              style={{
                left: `${slot.labelX * 100}%`,
                top: `${slot.labelY * 100}%`,
              }}
              className={`absolute -translate-x-1/2 -translate-y-1/2 text-[10.5px] sm:text-[11.5px] font-black pointer-events-none select-none font-mono-num ${
                slot.gear === 'R'
                  ? active
                    ? 'text-red-400 drop-shadow-[0_0_6px_rgba(248,113,113,0.8)]'
                    : 'text-red-400/90'
                  : active
                    ? 'text-sky-300 drop-shadow-[0_0_6px_rgba(125,211,252,0.75)]'
                    : 'text-slate-300/88'
              }`}
            >
              {slot.gear}
            </span>
          );
        })}

        {/* Subtle N tap indicator in empty lower-right quadrant */}
        <span
          style={{ left: '84%', top: '76%' }}
          className={`absolute -translate-x-1/2 -translate-y-1/2 text-[9px] font-extrabold tracking-wider pointer-events-none select-none font-mono-num ${
            gear === 'N' ? 'text-white' : 'text-slate-500/80'
          }`}
        >
          N
        </span>

        {/* Machined Leather-Top Shifter Knob */}
        <div
          style={{
            left: `${knobPos.x * 100}%`,
            top: `${knobPos.y * 100}%`,
            transition: dragPos ? 'none' : 'left 100ms ease-out, top 100ms ease-out',
          }}
          className={`absolute -translate-x-1/2 -translate-y-1/2 w-[30px] h-[30px] sm:w-[34px] sm:h-[34px] rounded-full flex items-center justify-center pointer-events-none shadow-[0_4px_14px_rgba(0,0,0,0.82)] border-2 ${
            isShaking
              ? 'bg-red-900 border-red-400 text-red-200'
              : gear === 'R'
                ? 'bg-gradient-to-b from-neutral-800 to-neutral-950 border-red-500 text-red-400 shadow-[0_0_12px_rgba(239,68,68,0.55)]'
                : gear === 'N'
                  ? 'bg-gradient-to-b from-neutral-700 to-neutral-900 border-slate-300/80 text-white'
                  : 'bg-gradient-to-b from-neutral-800 to-neutral-950 border-sky-400 text-sky-200 shadow-[0_0_12px_rgba(56,189,248,0.48)]'
          }`}
        >
          <span className="text-xs sm:text-[13px] font-black font-mono-num">{gear}</span>
        </div>
      </div>
    </div>
  );
};
