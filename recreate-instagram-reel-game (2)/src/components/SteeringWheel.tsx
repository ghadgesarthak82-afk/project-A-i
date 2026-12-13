import React, { useRef, useState } from 'react';
import { SteeringSize } from '../game/types';

interface SteeringWheelProps {
  value: number; // -1 (full left) .. 1 (full right)
  size?: SteeringSize;
  onChange: (next: number) => void;
  onRelease: () => void;
}

const MAX_DEG = 180; // full half-turn each way for crisp, natural big-wheel control

const SIZE_EXPR: Record<SteeringSize, string> = {
  medium: 'clamp(112px, min(35vh, 28vw), 184px)',
  large: 'clamp(132px, min(43vh, 34vw), 248px)',
  xl: 'clamp(142px, min(49vh, 36vw), 288px)',
};

/**
 * Large, realistic Mahindra Scorpio-N flat-bottom leather-wrapped steering wheel.
 * Grab anywhere on the rim and turn naturally; self-centres smoothly when released.
 */
export const SteeringWheel: React.FC<SteeringWheelProps> = ({
  value,
  size = 'large',
  onChange,
  onRelease,
}) => {
  const wheelRef = useRef<HTMLDivElement>(null);
  const pointerIdRef = useRef<number | null>(null);
  const lastAngleRef = useRef(0);
  const turnedRef = useRef(0);
  const [grabbed, setGrabbed] = useState(false);

  const readPointer = (clientX: number, clientY: number) => {
    const rect = wheelRef.current?.getBoundingClientRect();
    if (!rect) return { deg: 0, radius: 0 };
    const dx = clientX - (rect.left + rect.width / 2);
    const dy = clientY - (rect.top + rect.height / 2);
    return {
      deg: (Math.atan2(dy, dx) * 180) / Math.PI,
      radius: Math.hypot(dx, dy) / (rect.width / 2),
    };
  };

  const handleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (pointerIdRef.current !== null) return;
    pointerIdRef.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    lastAngleRef.current = readPointer(e.clientX, e.clientY).deg;
    turnedRef.current = value * MAX_DEG;
    setGrabbed(true);
    onChange(value);
  };

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    const p = readPointer(e.clientX, e.clientY);
    if (p.radius < 0.14) {
      lastAngleRef.current = p.deg;
      return;
    }
    let delta = p.deg - lastAngleRef.current;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    lastAngleRef.current = p.deg;
    turnedRef.current = Math.max(-MAX_DEG, Math.min(MAX_DEG, turnedRef.current + delta));
    onChange(turnedRef.current / MAX_DEG);
  };

  const handleUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    pointerIdRef.current = null;
    setGrabbed(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    onRelease();
  };

  const dim = SIZE_EXPR[size];
  const angleDeg = value * MAX_DEG;

  return (
    <div
      ref={wheelRef}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={handleUp}
      onLostPointerCapture={handleUp}
      className="relative flex-shrink-0 rounded-full pointer-events-auto cursor-grab active:cursor-grabbing touch-none select-none"
      style={{
        width: dim,
        height: dim,
        filter: grabbed
          ? 'drop-shadow(0 10px 26px rgba(0,0,0,0.68)) drop-shadow(0 0 10px rgba(245,158,11,0.28))'
          : 'drop-shadow(0 10px 22px rgba(0,0,0,0.6))',
      }}
      aria-label="Steering wheel"
      role="slider"
      aria-valuemin={-100}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
    >
      {/* Subtle fixed center reference notch at top so player always knows straight ahead */}
      <div className="absolute -top-1 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-amber-400/75 pointer-events-none" />

      <svg
        viewBox="0 0 160 160"
        className="w-full h-full pointer-events-none"
        style={{ transform: `rotate(${angleDeg}deg)` }}
      >
        <defs>
          <linearGradient id="sw-leather" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#3c424b" />
            <stop offset="0.35" stopColor="#20252c" />
            <stop offset="0.7" stopColor="#15191f" />
            <stop offset="1" stopColor="#2e343c" />
          </linearGradient>
          <linearGradient id="sw-chrome" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#e2e8f0" />
            <stop offset="0.45" stopColor="#9aa3af" />
            <stop offset="1" stopColor="#646d79" />
          </linearGradient>
          <radialGradient id="sw-airbag" cx="0.45" cy="0.35" r="0.75">
            <stop offset="0" stopColor="#2d333d" />
            <stop offset="0.65" stopColor="#1b2027" />
            <stop offset="1" stopColor="#12161b" />
          </radialGradient>
        </defs>

        {/* Soft translucent backing ring for clear contrast over any road/interior */}
        <circle cx="80" cy="80" r="76" fill="rgba(10,13,18,0.34)" />

        {/* Satin-chrome sculpted 3-spoke skeleton */}
        <path
          d="M 18 72 C 34 69, 46 67, 56 67 L 56 89 C 45 89, 34 86, 18 88 Z"
          fill="url(#sw-chrome)"
          stroke="#11161d"
          strokeWidth="1"
        />
        <path
          d="M 142 72 C 126 69, 114 67, 104 67 L 104 89 C 115 89, 126 86, 142 88 Z"
          fill="url(#sw-chrome)"
          stroke="#11161d"
          strokeWidth="1"
        />
        <path
          d="M 68 96 L 92 96 L 87 137 L 73 137 Z"
          fill="url(#sw-chrome)"
          stroke="#11161d"
          strokeWidth="1"
        />
        {/* Piano-black vertical spoke insert */}
        <path d="M 74 101 L 86 101 L 83.5 133 L 76.5 133 Z" fill="#10141a" />

        {/* Left & Right multifunction audio/cruise switch pods */}
        <rect x="26" y="71.5" width="27" height="14" rx="4" fill="#11151c" stroke="#475569" strokeWidth="0.8" />
        <circle cx="33" cy="76" r="1.4" fill="#cbd5e1" opacity="0.85" />
        <circle cx="33" cy="81" r="1.4" fill="#cbd5e1" opacity="0.85" />
        <rect x="38" y="75.5" width="5" height="6" rx="1.2" fill="#334155" stroke="#94a3b8" strokeWidth="0.6" />
        <circle cx="48" cy="78.5" r="1.6" fill="#cbd5e1" opacity="0.85" />

        <rect x="107" y="71.5" width="27" height="14" rx="4" fill="#11151c" stroke="#475569" strokeWidth="0.8" />
        <circle cx="112" cy="78.5" r="1.6" fill="#cbd5e1" opacity="0.85" />
        <rect x="117" y="75.5" width="5" height="6" rx="1.2" fill="#334155" stroke="#94a3b8" strokeWidth="0.6" />
        <circle cx="127" cy="76" r="1.4" fill="#cbd5e1" opacity="0.85" />
        <circle cx="127" cy="81" r="1.4" fill="#cbd5e1" opacity="0.85" />

        {/* Flat-bottom (D-cut) leather-wrapped outer rim */}
        <path
          d="M 80 14
             C 118 14, 146 42, 146 80
             C 146 112, 128 134, 101 138
             L 59 138
             C 32 134, 14 112, 14 80
             C 14 42, 42 14, 80 14 Z"
          fill="none"
          stroke="url(#sw-leather)"
          strokeWidth="17.5"
          strokeLinejoin="round"
        />

        {/* Subtle specular outer rim highlight */}
        <path
          d="M 80 6.5
             C 122 6.5, 153.5 38, 153.5 80
             C 153.5 116, 133 141, 102 145.5
             L 58 145.5
             C 27 141, 6.5 116, 6.5 80
             C 6.5 38, 38 6.5, 80 6.5 Z"
          fill="none"
          stroke={grabbed ? 'rgba(251,191,36,0.45)' : 'rgba(255,255,255,0.18)'}
          strokeWidth="1.3"
        />

        {/* Fine tan contrast stitching along inner edge of leather rim */}
        <path
          d="M 80 22
             C 113 22, 138 47, 138 80
             C 138 107, 122 126.5, 99 130
             L 61 130
             C 38 126.5, 22 107, 22 80
             C 22 47, 47 22, 80 22 Z"
          fill="none"
          stroke="rgba(212,163,115,0.55)"
          strokeWidth="1.2"
          strokeDasharray="3.2 3.2"
        />

        {/* Perforated leather side thumb-grip bands at 9 and 3 o'clock */}
        <path
          d="M 16 61 A 66 66 0 0 0 16 99"
          fill="none"
          stroke="#47505c"
          strokeWidth="16"
          strokeLinecap="round"
          opacity="0.42"
        />
        <path
          d="M 144 61 A 66 66 0 0 1 144 99"
          fill="none"
          stroke="#47505c"
          strokeWidth="16"
          strokeLinecap="round"
          opacity="0.42"
        />

        {/* Satin silver flat-bottom bezel clip at 6 o'clock */}
        <rect x="69" y="130" width="22" height="15.5" rx="3" fill="url(#sw-chrome)" opacity="0.9" />
        <rect x="74" y="135.5" width="12" height="4.5" rx="1.5" fill="#1e293b" />

        {/* Center airbag cover with stitched contour & chrome emblem ring */}
        <path
          d="M 55 68 C 55 58, 65 55, 80 55 C 95 55, 105 58, 105 68 L 103 89 C 101 98, 92 103, 80 103 C 68 103, 59 98, 57 89 Z"
          fill="url(#sw-airbag)"
          stroke="#475569"
          strokeWidth="1.4"
        />
        <ellipse cx="80" cy="78" rx="17.5" ry="12.5" fill="none" stroke="#94a3b8" strokeWidth="1.2" opacity="0.8" />

        {/* Twin-Peaks Mahindra emblem */}
        <path
          d="M 67.5 85 L 74.5 70 L 80 78.5 L 85.5 70 L 92.5 85"
          fill="none"
          stroke="#e2e8f0"
          strokeWidth="2.8"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* Amber 12 o'clock straight-ahead leather stripe */}
        <rect x="76.5" y="5.5" width="7" height="17" rx="2" fill="#f59e0b" />
        <rect x="78.5" y="6.5" width="3" height="15" rx="1" fill="#fde68a" opacity="0.5" />
      </svg>
    </div>
  );
};
