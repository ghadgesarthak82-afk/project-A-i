import React, { useState } from 'react';
import {
  Camera,
  Car,
  CloudRain,
  Compass,
  Gauge,
  Keyboard,
  LifeBuoy,
  MapPin,
  Moon,
  Move,
  Palette,
  Play,
  RotateCcw,
  Settings,
  Sun,
  Sunset,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { CARS, PAINT_OPTIONS } from '../game/vehicles';
import {
  CAMERA_OPTIONS,
  GameSettings,
  SteeringSize,
  TrafficDensity,
  WeatherMode,
} from '../game/types';

export interface TripSummary {
  km: number;
  seconds: number;
  maxKmh: number;
  kmPerL: number | null;
  stalls: number;
  collisions: number;
  shifts: number;
  sectionLabel: string;
}

interface PauseModalProps {
  settings: GameSettings;
  trip: TripSummary;
  onResume: () => void;
  onRecover: () => void;
  onNewTrip: () => void;
  onJumpRoad: (preset: '4-lane' | '6-lane' | '8-lane' | 'ghat') => void;
  onEditHud: () => void;
  onResetHud: () => void;
  onUpdateSettings: (patch: Partial<GameSettings>) => void;
}

function formatTime(totalSeconds: number): string {
  const s = Math.floor(totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

const WEATHER_OPTIONS: { id: WeatherMode; label: string; icon: React.ElementType }[] = [
  { id: 'sunny', label: 'Day', icon: Sun },
  { id: 'sunset', label: 'Sunset', icon: Sunset },
  { id: 'rain', label: 'Rain', icon: CloudRain },
  { id: 'night', label: 'Night', icon: Moon },
];

const TRAFFIC_OPTIONS: { id: TrafficDensity; label: string }[] = [
  { id: 'off', label: 'None' },
  { id: 'light', label: 'Light' },
  { id: 'heavy', label: 'Busy' },
];

const STEER_SIZE_OPTIONS: { id: SteeringSize; label: string }[] = [
  { id: 'medium', label: 'Medium' },
  { id: 'large', label: 'Big' },
  { id: 'xl', label: 'Extra Big' },
];

const ROAD_JUMPS: { id: '4-lane' | '6-lane' | '8-lane' | 'ghat'; label: string }[] = [
  { id: '4-lane', label: '4-Lane' },
  { id: '6-lane', label: '6-Lane' },
  { id: '8-lane', label: '8-Lane' },
  { id: 'ghat', label: 'Ghat Road' },
];

export const PauseModal: React.FC<PauseModalProps> = ({
  settings,
  trip,
  onResume,
  onRecover,
  onNewTrip,
  onJumpRoad,
  onEditHud,
  onResetHud,
  onUpdateSettings,
}) => {
  const [tab, setTab] = useState<'drive' | 'garage' | 'settings'>('drive');

  const avgKmh = trip.seconds > 1 ? (trip.km / trip.seconds) * 3600 : 0;
  const tripCells: { label: string; value: string; tone?: string }[] = [
    { label: 'Distance', value: `${trip.km.toFixed(2)} km` },
    { label: 'Drive time', value: formatTime(trip.seconds) },
    { label: 'Average speed', value: `${Math.round(avgKmh)} km/h` },
    { label: 'Top speed', value: `${Math.round(trip.maxKmh)} km/h` },
    { label: 'Fuel economy', value: trip.kmPerL ? `${trip.kmPerL.toFixed(1)} km/l` : '—' },
    { label: 'Gear changes', value: String(trip.shifts) },
    { label: 'Stalls', value: String(trip.stalls), tone: trip.stalls > 0 ? 'text-amber-300' : 'text-emerald-300' },
    { label: 'Collisions', value: String(trip.collisions), tone: trip.collisions > 0 ? 'text-red-300' : 'text-emerald-300' },
  ];

  const segBtn = (active: boolean) =>
    `py-1.5 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
      active ? 'bg-amber-400 text-neutral-950' : 'bg-white/8 text-slate-300 hover:bg-white/14'
    }`;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-3 sm:p-6 pointer-events-auto"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="hud-panel hud-carbon w-full max-w-2xl max-h-[92vh] rounded-3xl flex flex-col overflow-hidden border border-white/16">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-white truncate">
              Mahindra Scorpio-N
            </h2>
            <p className="text-xs text-slate-400">
              {trip.sectionLabel} · endless drive paused
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onResume}
              className="h-9 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer shadow-lg shadow-amber-500/25"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              Resume
            </button>
            <button
              type="button"
              onClick={onResume}
              className="w-9 h-9 rounded-xl bg-white/8 hover:bg-white/15 flex items-center justify-center text-slate-300 cursor-pointer"
              aria-label="Close menu"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 pb-2 flex items-center gap-2 border-b border-white/8">
          {(
            [
              { id: 'drive', label: 'Trip & Road', icon: Gauge },
              { id: 'garage', label: 'Scorpio-N & Paint', icon: Car },
              { id: 'settings', label: 'Controls & HUD', icon: Settings },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                tab === id
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
                  : 'text-slate-400 hover:text-white hover:bg-white/5 border border-transparent'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {tab === 'drive' && (
            <>
              {/* Trip computer */}
              <div className="p-4 rounded-2xl bg-black/35 border border-white/10">
                <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
                    <Gauge className="w-4 h-4" />
                    Trip computer
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onRecover}
                      className="h-8 px-3 rounded-xl bg-white/8 hover:bg-white/15 border border-white/12 text-[11px] font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer"
                    >
                      <LifeBuoy className="w-3.5 h-3.5" />
                      Back to lane
                    </button>
                    <button
                      type="button"
                      onClick={onNewTrip}
                      className="h-8 px-3 rounded-xl bg-white/8 hover:bg-white/15 border border-white/12 text-[11px] font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      New random route
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {tripCells.map((cell) => (
                    <div key={cell.label} className="rounded-xl bg-white/[0.05] px-3 py-2">
                      <div className="text-[10px] text-slate-400">{cell.label}</div>
                      <div className={`text-sm font-extrabold font-mono-num ${cell.tone ?? 'text-white'}`}>
                        {cell.value}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Quick Jump to Highway / Ghat Section */}
              <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/10">
                <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
                    <MapPin className="w-3.5 h-3.5 text-amber-400" />
                    Jump to road section
                  </div>
                  <span className="text-[10px] text-slate-400">
                    Automatically shifts randomly as you drive long distances
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {ROAD_JUMPS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onJumpRoad(opt.id)}
                      className="py-2 rounded-xl text-[11px] font-bold bg-white/8 hover:bg-amber-400 hover:text-neutral-950 text-slate-200 transition-colors cursor-pointer"
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Road conditions */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/10">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-200 mb-2">
                    <Sun className="w-3.5 h-3.5 text-amber-400" />
                    Sky & weather
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {WEATHER_OPTIONS.map(({ id, label, icon: Icon }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onUpdateSettings({ weather: id })}
                        className={segBtn(settings.weather === id)}
                      >
                        <Icon className="w-3 h-3" />
                        {label}
                      </button>
                    ))}
                  </div>
                  <p className="text-[10px] text-slate-500 mt-2">
                    Lit with real Poly Haven 360° skies. Rain lowers grip.
                  </p>
                </div>

                <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/10">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-200 mb-2">
                    <Car className="w-3.5 h-3.5 text-amber-400" />
                    Highway traffic
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {TRAFFIC_OPTIONS.map(({ id, label }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onUpdateSettings({ trafficDensity: id })}
                        className={segBtn(settings.trafficDensity === id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center justify-between mt-2.5">
                    <span className="text-[11px] font-semibold text-slate-300">Drive on the</span>
                    <div className="flex gap-1">
                      {(['left', 'right'] as const).map((side) => (
                        <button
                          key={side}
                          type="button"
                          onClick={() => onUpdateSettings({ trafficSide: side })}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                            settings.trafficSide === side
                              ? 'bg-amber-400 text-neutral-950'
                              : 'bg-white/8 text-slate-300'
                          }`}
                        >
                          {side === 'left' ? 'Left' : 'Right'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Camera viewpoint selector */}
              <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/10">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
                    <Camera className="w-3.5 h-3.5 text-amber-400" />
                    Camera angle
                  </div>
                  <span className="text-[10px] text-slate-400">
                    Drag screen inside cabin or Orbit to look around
                  </span>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                  {CAMERA_OPTIONS.map((cam) => (
                    <button
                      key={cam.id}
                      type="button"
                      onClick={() => onUpdateSettings({ cameraMode: cam.id })}
                      className={segBtn(settings.cameraMode === cam.id)}
                    >
                      {cam.shortLabel}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {tab === 'garage' && (
            <>
              <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/10">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-200 mb-2.5">
                  <Palette className="w-3.5 h-3.5 text-amber-400" />
                  Factory Metallic Paint
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                  {PAINT_OPTIONS.map((p) => {
                    const active = settings.paintId === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => onUpdateSettings({ paintId: p.id })}
                        className={`p-2 rounded-xl border flex flex-col items-center gap-1.5 transition-all cursor-pointer ${
                          active
                            ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                            : 'bg-black/25 border-white/10 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        <span
                          className="w-7 h-7 rounded-full border border-white/35 shadow-inner"
                          style={{ backgroundColor: p.swatch }}
                        />
                        <span className="text-[10px] font-semibold leading-tight text-center">
                          {p.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2.5">
                {CARS.map((car) => {
                  const selected = car.id === settings.selectedCarId;
                  return (
                    <button
                      key={car.id}
                      type="button"
                      onClick={() => onUpdateSettings({ selectedCarId: car.id })}
                      className={`w-full text-left p-4 rounded-2xl border transition-all flex items-center justify-between gap-4 cursor-pointer ${
                        selected
                          ? 'bg-amber-500/15 border-amber-400/70'
                          : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/10'
                      }`}
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div
                          className="w-11 h-11 rounded-xl flex items-center justify-center border border-white/20 shadow-inner flex-shrink-0"
                          style={{ backgroundColor: car.accentColor }}
                        >
                          <Car className="w-6 h-6 text-white" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-sm font-extrabold text-white">{car.name}</h3>
                            <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-white/12 text-amber-300">
                              {car.badge}
                            </span>
                          </div>
                          <p className="text-xs text-slate-400 mt-0.5">{car.subtitle}</p>
                        </div>
                      </div>
                      <span
                        className={`text-xs font-bold px-3 py-1.5 rounded-xl flex-shrink-0 ${
                          selected ? 'bg-amber-400 text-neutral-950' : 'bg-white/10 text-slate-300'
                        }`}
                      >
                        {selected ? 'Driving' : 'Select'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {tab === 'settings' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/10 space-y-2.5">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-200 mb-2">
                      <Compass className="w-3.5 h-3.5 text-amber-400" />
                      Steering & Assist
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ steeringMode: 'manual' })}
                        className={segBtn(settings.steeringMode === 'manual')}
                      >
                        Manual steer
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ steeringMode: 'lane-assist' })}
                        className={segBtn(settings.steeringMode === 'lane-assist')}
                      >
                        Auto assist
                      </button>
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold text-slate-400 mb-1">
                      Steering wheel size
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {STEER_SIZE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onUpdateSettings({ steeringSize: opt.id })}
                          className={segBtn(settings.steeringSize === opt.id)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/10 flex flex-col justify-between gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-slate-200">Hold clutch on mouse up</div>
                      <div className="text-[10px] text-slate-500">Off = springs back naturally</div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({ stickyMouseClutch: !settings.stickyMouseClutch })
                      }
                      className={`px-3 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        settings.stickyMouseClutch
                          ? 'bg-amber-500/25 text-amber-300 border border-amber-400/40'
                          : 'bg-white/8 text-slate-300'
                      }`}
                    >
                      {settings.stickyMouseClutch ? 'On' : 'Off'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                      {settings.soundEnabled ? (
                        <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <VolumeX className="w-3.5 h-3.5 text-slate-500" />
                      )}
                      Engine & Audio
                    </span>
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ soundEnabled: !settings.soundEnabled })}
                      className={`px-3 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        settings.soundEnabled
                          ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-400/40'
                          : 'bg-white/8 text-slate-400'
                      }`}
                    >
                      {settings.soundEnabled ? 'On' : 'Muted'}
                    </button>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings.soundVolume}
                    onChange={(e) => onUpdateSettings({ soundVolume: parseFloat(e.target.value) })}
                    className="w-full accent-amber-400 cursor-pointer"
                    aria-label="Volume"
                  />
                </div>
              </div>

              {/* Movable HUD Editor Row */}
              <div className="p-3.5 rounded-2xl bg-sky-500/[0.07] border border-sky-400/25 flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <div className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Move className="w-3.5 h-3.5 text-sky-400" />
                    Customize / Move HUD Controls
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Drag steering wheel, pedals, tachometer, shifter, or trip bar anywhere on screen.
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onResetHud}
                    className="h-8 px-3 rounded-xl bg-white/8 hover:bg-white/15 text-[11px] font-bold text-slate-200 cursor-pointer"
                  >
                    Reset
                  </button>
                  <button
                    type="button"
                    onClick={onEditHud}
                    className="h-8 px-3.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-neutral-950 text-[11px] font-extrabold cursor-pointer"
                  >
                    Edit Layout
                  </button>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-black/35 border border-white/10">
                <div className="flex items-center gap-2 text-xs font-bold text-amber-300 mb-2.5">
                  <Keyboard className="w-4 h-4" />
                  Keyboard & Numpad Controls
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1.5 text-[11px]">
                  {[
                    ['Steer', 'A / D or ← / →'],
                    ['Gas / Brake', 'W / S or ↑ / ↓'],
                    ['Clutch pedal', 'Shift'],
                    ['Hold half-clutch', 'F or Ctrl'],
                    ['Gate R/1 · 2/3 · 4/5 · 6', 'Num 1–6 / 1–6'],
                    ['Neutral / Reverse', 'Num 0 / Num . / R'],
                    ['Start / stop engine', 'E'],
                    ['Handbrake', 'Space or P'],
                    ['Horn', 'H'],
                    ['Camera / picker', 'C / V'],
                    ['Fullscreen', 'M'],
                    ['Back to lane', 'Backspace'],
                  ].map(([action, key]) => (
                    <div key={action} className="flex justify-between gap-2 text-slate-300">
                      <span>{action}</span>
                      <kbd className="px-1.5 py-0.5 rounded bg-white/10 font-mono-num text-amber-200 whitespace-nowrap">
                        {key}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
