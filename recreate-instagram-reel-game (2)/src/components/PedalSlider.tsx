import React, { useCallback, useEffect, useRef } from 'react';

export type PedalKind = 'clutch' | 'brake' | 'gas';

interface PedalSliderProps {
  kind: PedalKind;
  value: number; // 0 (released / bottom) .. 1 (fully pressed / top)
  onChange: (next: number, pointerType: string) => void;
  onRelease: (pointerType: string) => void;
  stickyHoldActive?: boolean;
}

/**
 * Realistic machined brushed-aluminum automotive vertical pedal slider.
 * Includes lostpointercapture + window blur guards so pedals never get stuck.
 */
export const PedalSlider: React.FC<PedalSliderProps> = ({
  kind,
  value,
  onChange,
  onRelease,
  stickyHoldActive = false,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const activePointerRef = useRef<number | null>(null);
  const activeTypeRef = useRef<string>('mouse');

  const releaseNow = useCallback(
    (pointerType?: string) => {
      if (activePointerRef.current === null) return;
      const pType = pointerType ?? activeTypeRef.current;
      activePointerRef.current = null;
      onRelease(pType);
    },
    [onRelease]
  );

  useEffect(() => {
    const onBlur = () => releaseNow('blur');
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [releaseNow]);

  const computeValueFromClientY = (clientY: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    const padHalf = 22;
    const usableH = Math.max(12, rect.height - padHalf * 2);
    const distFromBottom = rect.bottom - padHalf - clientY;
    return Math.max(0, Math.min(1, distFromBottom / usableH));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    activePointerRef.current = e.pointerId;
    activeTypeRef.current = e.pointerType;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    onChange(computeValueFromClientY(e.clientY), e.pointerType);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerRef.current !== e.pointerId) return;
    e.stopPropagation();
    // Safety guard: if primary mouse button was somehow released off-screen, release immediately!
    if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
      releaseNow('mouse');
      return;
    }
    onChange(computeValueFromClientY(e.clientY), e.pointerType);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerRef.current !== e.pointerId) return;
    e.stopPropagation();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    releaseNow(e.pointerType);
  };

  const isPressed = value > 0.03;
  const pct = Math.round(value * 100);

  const sizeClasses =
    kind === 'clutch'
      ? 'w-[66px] sm:w-[82px] h-[clamp(150px,44vh,264px)]'
      : kind === 'gas'
        ? 'w-[66px] sm:w-[82px] h-[clamp(148px,43vh,258px)]'
        : 'w-[60px] sm:w-[76px] h-[clamp(118px,32vh,188px)]';

  const padHeight = kind === 'gas' ? 46 : 38;

  const outerBorderClass =
    kind === 'gas' && isPressed
      ? 'border-emerald-400/80 shadow-[0_0_20px_rgba(16,185,129,0.28)]'
      : kind === 'brake' && isPressed
        ? 'border-red-500/80 shadow-[0_0_18px_rgba(239,68,68,0.3)]'
        : kind === 'clutch' && isPressed
          ? 'border-slate-300/60 shadow-[0_0_16px_rgba(226,232,240,0.18)]'
          : 'border-white/14';

  const ledColor =
    kind === 'gas'
      ? isPressed
        ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]'
        : 'bg-emerald-900/70'
      : kind === 'brake'
        ? isPressed
          ? 'bg-red-500 shadow-[0_0_8px_#ef4444]'
          : 'bg-red-950/80'
        : isPressed
          ? 'bg-sky-200 shadow-[0_0_8px_#bae6fd]'
          : 'bg-slate-700/70';

  const labelColor =
    kind === 'clutch'
      ? 'text-slate-200'
      : kind === 'brake'
        ? 'text-red-300'
        : 'text-emerald-300';

  const labelText = kind === 'clutch' ? 'CLUTCH' : kind === 'brake' ? 'BRAKE' : 'GAS';

  return (
    <div
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onLostPointerCapture={handlePointerUp}
      className={`hud-panel hud-carbon relative ${sizeClasses} rounded-2xl px-2 py-2 flex flex-col items-center pointer-events-auto cursor-ns-resize transition-[border-color,box-shadow] duration-100 touch-none ${outerBorderClass}`}
      aria-label={`${labelText} pedal slider`}
    >
      {/* Top recessed indicator LED + etched label */}
      <div className="flex flex-col items-center gap-1 mb-1.5 pointer-events-none">
        <span className={`w-6 h-1 rounded-full transition-all duration-100 ${ledColor}`} />
        <span className={`text-[9.5px] sm:text-[10.5px] font-extrabold tracking-[0.14em] ${labelColor}`}>
          {labelText}
        </span>
      </div>

      {/* Machined vertical hydraulic travel slot (clean — NO yellow bar inside Clutch!) */}
      <div
        ref={trackRef}
        className="relative flex-1 w-full flex justify-center overflow-hidden rounded-xl bg-black/45 border border-white/[0.07] shadow-[inset_0_4px_14px_rgba(0,0,0,0.8)]"
      >
        {/* Subtle milled calibration hash lines */}
        <div className="absolute inset-x-1.5 inset-y-4 flex flex-col justify-between pointer-events-none opacity-25">
          {[0, 1, 2, 3, 4].map((t) => (
            <div key={t} className="w-full flex justify-between">
              <span className="w-2 h-px bg-slate-300" />
              <span className="w-2 h-px bg-slate-300" />
            </div>
          ))}
        </div>

        {/* Center steel strut rail */}
        <div className="relative w-4 sm:w-5 h-full bg-gradient-to-r from-neutral-950 via-neutral-800/80 to-neutral-950 border-x border-white/[0.06] overflow-hidden">
          {kind === 'gas' && (
            <div
              className="absolute bottom-0 left-0 right-0"
              style={{
                height: `${pct}%`,
                background: 'linear-gradient(0deg, #065f46 0%, #10b981 65%, #6ee7b7 100%)',
                boxShadow: isPressed ? '0 0 12px rgba(52,211,153,0.75)' : 'none',
              }}
            />
          )}

          {kind === 'brake' && (
            <div
              className="absolute bottom-0 left-0 right-0"
              style={{
                height: `${pct}%`,
                background: 'linear-gradient(0deg, #7f1d1d 0%, #dc2626 70%, #f87171 100%)',
                boxShadow: isPressed ? '0 0 12px rgba(239,68,68,0.75)' : 'none',
              }}
            />
          )}

          {kind === 'clutch' && (
            <div
              className="absolute bottom-0 left-0 right-0"
              style={{
                height: `${pct}%`,
                background: 'linear-gradient(90deg, #475569 0%, #cbd5e1 45%, #64748b 100%)',
              }}
            />
          )}
        </div>

        {/* Sculpted brushed-aluminum pedal plate with rubber traction ribs */}
        <div
          style={{
            bottom: `calc(${value} * (100% - ${padHeight}px))`,
            height: `${padHeight}px`,
          }}
          className={`pedal-pad absolute left-1 right-1 rounded-lg p-1.5 pointer-events-none flex flex-col justify-between ${
            kind === 'gas' && isPressed
              ? 'ring-1 ring-emerald-300/75'
              : kind === 'brake' && isPressed
                ? 'ring-1 ring-red-400/75'
                : ''
          }`}
        >
          <div className="flex justify-between px-0.5 opacity-60">
            <span className="w-1 h-1 rounded-full bg-slate-700" />
            <span className="w-1 h-1 rounded-full bg-slate-700" />
          </div>
          <div className="pedal-grooves w-full flex-1 my-0.5 rounded-[3px]" />
          <div className="flex justify-between px-0.5 opacity-60">
            <span className="w-1 h-1 rounded-full bg-slate-700" />
            <span className="w-1 h-1 rounded-full bg-slate-700" />
          </div>
        </div>
      </div>

      {/* Tiny numeric travel badge only if user opted into sticky mouse hold */}
      {kind === 'clutch' && stickyHoldActive && value > 0.05 && (
        <div className="mt-1 text-[8px] font-bold font-mono-num tracking-wider text-slate-300 pointer-events-none">
          HOLD {pct}%
        </div>
      )}
    </div>
  );
};
