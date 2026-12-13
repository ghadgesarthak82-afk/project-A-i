import React from 'react';
import { Gear } from '../game/types';

interface TopClusterProps {
  rpm: number;
  maxRpm: number;
  redlineRpm: number;
  gear: Gear;
  speedKmh: number;
  biteMeter: number;
  clutchEngagement: number;
  inBiteZone: boolean;
  engineRunning: boolean;
  cranking: boolean;
  stalled: boolean;
  clutchTemp: number;
  slopePercent: number;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export const TopCluster: React.FC<TopClusterProps> = ({
  rpm,
  maxRpm,
  redlineRpm,
  gear,
  speedKmh,
  biteMeter,
  clutchEngagement,
  inBiteZone,
  engineRunning,
  cranking,
  stalled,
  clutchTemp,
  slopePercent,
}) => {
  const dialMaxK = Math.ceil(maxRpm / 1000);
  const startAngle = -135;
  const sweep = 270;
  const clampedRpm = Math.max(0, Math.min(rpm, dialMaxK * 1000));
  const rpmRatio = clampedRpm / (dialMaxK * 1000);
  const needleAngle = startAngle + rpmRatio * sweep;
  const redlineStartAngle = startAngle + (redlineRpm / (dialMaxK * 1000)) * sweep;
  const redlineEndAngle = startAngle + sweep;

  const isRedline = rpm >= redlineRpm;
  const absSpeed = Math.round(Math.abs(speedKmh));
  const displayRpm = Math.round(rpm);

  const plateGap = (1 - clutchEngagement) * 5.2;
  const plateColor =
    gear === 'N'
      ? '#64748b'
      : clutchEngagement > 0.85
        ? '#e2e8f0'
        : inBiteZone
          ? '#38bdf8'
          : '#94a3b8';

  const gearTextColor =
    gear === 'R' ? 'text-red-400' : gear === 'N' ? 'text-slate-300' : 'text-white';
  const gearBorderColor =
    gear === 'R'
      ? 'border-red-500/75 shadow-[inset_0_0_12px_rgba(239,68,68,0.22)]'
      : gear === 'N'
        ? 'border-white/15'
        : 'border-sky-400/55 shadow-[inset_0_0_14px_rgba(56,189,248,0.18)]';

  return (
    <div className="hud-panel hud-carbon rounded-2xl px-4 py-2 sm:px-5 sm:py-2.5 flex items-center gap-3.5 sm:gap-5 pointer-events-auto border border-white/16">
      {/* LEFT: Precision Analog Tachometer */}
      <div className="relative w-[78px] h-[74px] sm:w-[92px] sm:h-[84px] flex-shrink-0">
        <svg viewBox="0 0 100 94" className="w-full h-full overflow-visible">
          <defs>
            <radialGradient id="dial-bg" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="rgba(30,41,59,0.55)" />
              <stop offset="100%" stopColor="rgba(4,7,12,0.88)" />
            </radialGradient>
          </defs>
          <circle cx="50" cy="48" r="41" fill="url(#dial-bg)" stroke="rgba(255,255,255,0.14)" strokeWidth="1.2" />

          <path
            d={describeArc(50, 48, 36.5, startAngle, redlineEndAngle)}
            fill="none"
            stroke="rgba(255,255,255,0.11)"
            strokeWidth="5"
            strokeLinecap="round"
          />

          <path
            d={describeArc(50, 48, 36.5, redlineStartAngle, redlineEndAngle)}
            fill="none"
            stroke="rgba(239,68,68,0.88)"
            strokeWidth="5"
            strokeLinecap="round"
          />

          {rpmRatio > 0.01 && (
            <path
              d={describeArc(50, 48, 36.5, startAngle, needleAngle)}
              fill="none"
              stroke={isRedline ? '#ef4444' : '#38bdf8'}
              strokeWidth="5"
              strokeLinecap="round"
              style={{
                filter: isRedline
                  ? 'drop-shadow(0 0 4px rgba(239,68,68,0.85))'
                  : 'drop-shadow(0 0 4px rgba(56,189,248,0.75))',
              }}
            />
          )}

          {Array.from({ length: dialMaxK }).map((_, idx) => {
            const ang = startAngle + ((idx + 0.5) / dialMaxK) * sweep;
            const pOuter = polarToCartesian(50, 48, 33, ang);
            const pInner = polarToCartesian(50, 48, 30.5, ang);
            return (
              <line
                key={`m-${idx}`}
                x1={pOuter.x}
                y1={pOuter.y}
                x2={pInner.x}
                y2={pInner.y}
                stroke="rgba(255,255,255,0.34)"
                strokeWidth="1"
              />
            );
          })}

          {Array.from({ length: dialMaxK + 1 }).map((_, idx) => {
            const ang = startAngle + (idx / dialMaxK) * sweep;
            const pOuter = polarToCartesian(50, 48, 33, ang);
            const pInner = polarToCartesian(50, 48, 28.5, ang);
            const pText = polarToCartesian(50, 48, 22, ang);
            const isRedTick = idx * 1000 >= redlineRpm;
            return (
              <g key={idx}>
                <line
                  x1={pOuter.x}
                  y1={pOuter.y}
                  x2={pInner.x}
                  y2={pInner.y}
                  stroke={isRedTick ? '#f87171' : 'rgba(241,245,249,0.82)'}
                  strokeWidth="1.5"
                />
                <text
                  x={pText.x}
                  y={pText.y}
                  fill={isRedTick ? '#f87171' : 'rgba(226,232,240,0.92)'}
                  fontSize="7.8"
                  fontWeight="700"
                  textAnchor="middle"
                  dominantBaseline="central"
                >
                  {idx}
                </text>
              </g>
            );
          })}

          <g transform={`rotate(${needleAngle} 50 48)`}>
            <line
              x1="50"
              y1="52"
              x2="50"
              y2="16"
              stroke="#fb5430"
              strokeWidth="2.3"
              strokeLinecap="round"
            />
          </g>
          <circle cx="50" cy="48" r="4.2" fill="#e2e8f0" stroke="#0f172a" strokeWidth="1.5" />

          <text
            x="50"
            y="81"
            fill={stalled ? '#f87171' : cranking ? '#38bdf8' : '#f8fafc'}
            fontSize="10.8"
            fontWeight="800"
            textAnchor="middle"
            className="font-mono-num"
          >
            {stalled ? 'STALL' : cranking ? 'CRANK' : !engineRunning ? 'OFF' : displayRpm}
          </text>
        </svg>
      </div>

      {/* CENTER: Gear Display + Live Mechanical Clutch Disc Coupling Icon */}
      <div className="flex flex-col items-center justify-center gap-1.5">
        <div
          className={`w-11 h-11 sm:w-12 sm:h-12 rounded-xl border ${gearBorderColor} bg-black/55 flex items-center justify-center`}
        >
          <span className={`text-2xl sm:text-[28px] font-black leading-none font-mono-num ${gearTextColor}`}>
            {gear}
          </span>
        </div>

        <svg viewBox="0 0 56 16" className="w-12 h-3.5" aria-label="Clutch coupling">
          <circle cx="8" cy="8" r="3.8" fill="none" stroke={engineRunning ? '#cbd5e1' : '#475569'} strokeWidth="1.7" />
          <line x1="12" y1="8" x2={25 - plateGap} y2="8" stroke={engineRunning ? '#cbd5e1' : '#475569'} strokeWidth="1.7" />
          <line x1={25 - plateGap} y1="3" x2={25 - plateGap} y2="13" stroke={plateColor} strokeWidth="2.4" strokeLinecap="round" />
          <line x1={29 + plateGap} y1="3" x2={29 + plateGap} y2="13" stroke={plateColor} strokeWidth="2.4" strokeLinecap="round" />
          <line x1={29 + plateGap} y1="8" x2="48" y2="8" stroke={plateColor} strokeWidth="1.7" />
        </svg>
      </div>

      {/* RIGHT: Digital Speedometer + Slope Indicator + Sleek Coupling Bar */}
      <div className="flex flex-col items-center justify-center min-w-[82px] sm:min-w-[96px]">
        <div className="flex flex-col items-center leading-none">
          <span className="text-[28px] sm:text-[34px] font-black tracking-tight text-white font-mono-num leading-none">
            {absSpeed}
          </span>
          <div className="flex items-center gap-1.5 mt-1">
            <span className="text-[10px] font-semibold text-slate-400 tracking-wider uppercase">
              km/h
            </span>
            {Math.abs(slopePercent) >= 1.5 && (
              <span
                className={`text-[9px] font-extrabold font-mono-num px-1.5 py-[1px] rounded ${
                  slopePercent >= 8
                    ? 'bg-red-500/25 text-red-300 border border-red-400/35'
                    : slopePercent > 0
                      ? 'bg-amber-500/22 text-amber-300 border border-amber-400/30'
                      : 'bg-sky-500/22 text-sky-300 border border-sky-400/30'
                }`}
              >
                {slopePercent > 0 ? '▲' : '▼'}
                {Math.abs(Math.round(slopePercent))}%
              </span>
            )}
          </div>
        </div>

        <div className="w-full mt-2 flex flex-col items-center">
          <div className="w-full h-1 rounded-full bg-white/12 overflow-hidden">
            <div
              className="h-full rounded-full transition-[width] duration-75"
              style={{
                width: `${Math.round(biteMeter * 100)}%`,
                background:
                  clutchTemp > 0.65
                    ? 'linear-gradient(90deg, #f97316, #ef4444)'
                    : 'linear-gradient(90deg, #64748b, #e2e8f0)',
              }}
            />
          </div>
          <span
            className={`text-[8.5px] font-bold uppercase tracking-[0.14em] mt-1 ${
              clutchTemp > 0.65 ? 'text-red-400' : 'text-slate-400'
            }`}
          >
            {clutchTemp > 0.65 ? 'clutch hot' : 'lock'}
          </span>
        </div>
      </div>
    </div>
  );
};
