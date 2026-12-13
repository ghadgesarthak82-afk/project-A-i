import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronDown,
  LifeBuoy,
  Maximize2,
  Megaphone,
  Minimize2,
  Move,
  Pause,
  RotateCcw,
} from 'lucide-react';
import { Scene3D } from './game/Scene3D';
import { VehiclePhysics } from './game/physics';
import { findSectionZ, reseedRoad, roadKindAt, roadSectionLabel } from './game/road';
import { EngineSound } from './game/sound';
import { TrafficManager } from './game/traffic';
import { getCarById, getPaintById } from './game/vehicles';
import {
  CAMERA_OPTIONS,
  CameraMode,
  ControlInputs,
  FeedbackBanner,
  GameSettings,
  Gear,
  HudOffsets,
  HudWidgetId,
  RoadKind,
} from './game/types';
import { TopCluster } from './components/TopCluster';
import { HShifter } from './components/HShifter';
import { PedalSlider } from './components/PedalSlider';
import { SteeringWheel } from './components/SteeringWheel';
import { DraggableHudItem } from './components/DraggableHudItem';
import { PauseModal, TripSummary } from './components/PauseModal';

const HUD_LAYOUT_STORAGE_KEY = 'scorpio_hud_layout_v1';

function loadHudOffsets(): HudOffsets {
  try {
    const raw = localStorage.getItem(HUD_LAYOUT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveHudOffsets(offsets: HudOffsets): void {
  try {
    localStorage.setItem(HUD_LAYOUT_STORAGE_KEY, JSON.stringify(offsets));
  } catch {
    // ignore storage quota errors
  }
}

interface FullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  msFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
  msExitFullscreen?: () => Promise<void> | void;
}

interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
  msRequestFullscreen?: () => Promise<void> | void;
}

function getFullscreenElement(): Element | null {
  const d = document as FullscreenDocument;
  return d.fullscreenElement ?? d.webkitFullscreenElement ?? d.msFullscreenElement ?? null;
}

/**
 * Resolves a manual gear selection from top-row digits, letter shortcuts, AND Numpad keys —
 * including OS-level Shift+Numpad NumLock overrides (End->1, ArrowDown->2, etc. on DOM_KEY_LOCATION_NUMPAD).
 */
function resolveGearFromKey(e: KeyboardEvent): Gear | null {
  switch (e.code) {
    case 'Digit1':
    case 'Numpad1':
      return '1';
    case 'Digit2':
    case 'Numpad2':
      return '2';
    case 'Digit3':
    case 'Numpad3':
      return '3';
    case 'Digit4':
    case 'Numpad4':
      return '4';
    case 'Digit5':
    case 'Numpad5':
      return '5';
    case 'Digit6':
    case 'Numpad6':
      return '6';
    case 'Digit0':
    case 'Numpad0':
    case 'KeyN':
      return 'N';
    case 'NumpadDecimal':
    case 'NumpadSubtract':
    case 'NumpadDivide':
    case 'KeyR':
      return 'R';
  }
  if (e.location === KeyboardEvent.DOM_KEY_LOCATION_NUMPAD) {
    const map: Record<string, Gear> = {
      '1': '1',
      End: '1',
      '2': '2',
      ArrowDown: '2',
      Down: '2',
      '3': '3',
      PageDown: '3',
      '4': '4',
      ArrowLeft: '4',
      Left: '4',
      '5': '5',
      Clear: '5',
      Unidentified: '5',
      '6': '6',
      ArrowRight: '6',
      Right: '6',
      '0': 'N',
      Insert: 'N',
      '.': 'R',
      Delete: 'R',
      Del: 'R',
      '-': 'R',
    };
    return map[e.key] ?? null;
  }
  return null;
}

interface HudSnapshot {
  rpm: number;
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
  tripM: number;
  fuelUsedL: number;
  elapsedSec: number;
  sectionLabel: string;
  roadKind: RoadKind;
  clutchInput: number;
  brakeInput: number;
  gasInput: number;
  steerInput: number;
  handbrake: boolean;
  handbrakeDrag: boolean;
  stickyMouseClutch: boolean;
}

const INITIAL_SETTINGS: GameSettings = {
  steeringMode: 'manual',
  steeringSize: 'large',
  stickyMouseClutch: false, // Default OFF so clutch springs back smoothly and never gets stuck!
  trafficSide: 'left',
  trafficDensity: 'light',
  weather: 'sunny',
  soundEnabled: true,
  soundVolume: 0.65,
  cameraMode: 'chase',
  selectedCarId: 'scorpio-n-diesel',
  paintId: 'red-rage',
};

const INTERIOR_CAMS = CAMERA_OPTIONS.filter((c) => c.group === 'interior');
const EXTERIOR_CAMS = CAMERA_OPTIONS.filter((c) => c.group === 'exterior');

function freshPointerState() {
  return {
    clutchActive: false,
    clutchValue: 0,
    clutchStickyMouse: false,
    brakeActive: false,
    brakeValue: 0,
    gasActive: false,
    gasValue: 0,
    steerActive: false,
    steerValue: 0,
  };
}

function formatClock(totalSeconds: number): string {
  const s = Math.floor(totalSeconds);
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function App() {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<Scene3D | null>(null);
  const physicsRef = useRef<VehiclePhysics | null>(null);
  const soundRef = useRef<EngineSound | null>(null);
  const trafficRef = useRef<TrafficManager | null>(null);

  const [settings, setSettings] = useState<GameSettings>(INITIAL_SETTINGS);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  pausedRef.current = paused;

  const [editingHud, setEditingHud] = useState(false);
  const [hudOffsets, setHudOffsets] = useState<HudOffsets>(loadHudOffsets);

  const [camMenuOpen, setCamMenuOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => !!getFullscreenElement());

  const [tripSummary, setTripSummary] = useState<TripSummary>({
    km: 0,
    seconds: 0,
    maxKmh: 0,
    kmPerL: null,
    stalls: 0,
    collisions: 0,
    shifts: 0,
    sectionLabel: roadSectionLabel(0),
  });

  const [grindFlash, setGrindFlash] = useState(false);
  const [banner, setBanner] = useState<FeedbackBanner | null>(null);
  const bannerTimerRef = useRef<number | null>(null);
  const bannerIdRef = useRef(0);
  const lastSectionRef = useRef<string>(roadSectionLabel(0));

  const inputsRef = useRef<ControlInputs>({
    clutch: 0,
    brake: 0,
    gas: 0,
    steer: 0,
    handbrake: true,
  });
  const pointerRef = useRef(freshPointerState());
  const lookDragRef = useRef<{ pointerId: number | null; lastX: number; lastY: number }>({
    pointerId: null,
    lastX: 0,
    lastY: 0,
  });
  const keysRef = useRef<Set<string>>(new Set());

  const currentCar = getCarById(settings.selectedCarId);
  const activeCameraMeta =
    CAMERA_OPTIONS.find((c) => c.id === settings.cameraMode) ?? CAMERA_OPTIONS[0];

  const [hud, setHud] = useState<HudSnapshot>(() => ({
    rpm: currentCar.idleRpm,
    gear: 'N',
    speedKmh: 0,
    biteMeter: 0,
    clutchEngagement: 1,
    inBiteZone: false,
    engineRunning: true,
    cranking: false,
    stalled: false,
    clutchTemp: 0,
    slopePercent: 0,
    tripM: 0,
    fuelUsedL: 0,
    elapsedSec: 0,
    sectionLabel: roadSectionLabel(0),
    roadKind: roadKindAt(0),
    clutchInput: 0,
    brakeInput: 0,
    gasInput: 0,
    steerInput: 0,
    handbrake: true,
    handbrakeDrag: false,
    stickyMouseClutch: false,
  }));

  const pushFeedback = useCallback(
    (text: string, tone: 'info' | 'good' | 'warn' | 'error' = 'info', durationMs = 2800) => {
      bannerIdRef.current += 1;
      setBanner({ id: bannerIdRef.current, text, tone });
      if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = window.setTimeout(() => setBanner(null), durationMs);
    },
    []
  );

  const unlockAudio = useCallback(() => {
    soundRef.current?.unlock();
  }, []);

  const parkControls = useCallback(() => {
    Object.assign(inputsRef.current, { clutch: 0, brake: 0, gas: 0, steer: 0, handbrake: true });
    pointerRef.current = freshPointerState();
    keysRef.current.clear();
  }, []);

  const handleMoveHudWidget = useCallback((id: HudWidgetId, next: { x: number; y: number }) => {
    setHudOffsets((prev) => {
      const updated = { ...prev, [id]: next };
      saveHudOffsets(updated);
      return updated;
    });
  }, []);

  const handleResetHudLayout = useCallback(() => {
    setHudOffsets({});
    saveHudOffsets({});
    pushFeedback('HUD layout reset to default', 'info', 1800);
  }, [pushFeedback]);

  // Safety global mouse-up guard so no pedal or wheel can ever stick if pointer leaves viewport
  useEffect(() => {
    const clearMousePedals = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
        const ptr = pointerRef.current;
        ptr.clutchActive = false;
        ptr.brakeActive = false;
        ptr.gasActive = false;
        ptr.steerActive = false;
        if (!settingsRef.current.stickyMouseClutch) {
          ptr.clutchStickyMouse = false;
        }
      }
    };
    window.addEventListener('pointerup', clearMousePedals);
    window.addEventListener('pointercancel', clearMousePedals);
    return () => {
      window.removeEventListener('pointerup', clearMousePedals);
      window.removeEventListener('pointercancel', clearMousePedals);
    };
  }, []);

  // Fullscreen listener & toggle
  useEffect(() => {
    const syncFullscreen = () => {
      setIsFullscreen(!!getFullscreenElement());
      window.setTimeout(() => sceneRef.current?.handleResize(), 60);
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    document.addEventListener('webkitfullscreenchange', syncFullscreen);
    document.addEventListener('msfullscreenchange', syncFullscreen);
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
      document.removeEventListener('webkitfullscreenchange', syncFullscreen);
      document.removeEventListener('msfullscreenchange', syncFullscreen);
    };
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    unlockAudio();
    try {
      const d = document as FullscreenDocument;
      if (getFullscreenElement()) {
        if (d.exitFullscreen) await d.exitFullscreen();
        else if (d.webkitExitFullscreen) await d.webkitExitFullscreen();
        else if (d.msExitFullscreen) await d.msExitFullscreen();
        pushFeedback('Exited fullscreen', 'info', 1400);
      } else {
        const target = (rootRef.current ?? document.documentElement) as FullscreenElement;
        if (target.requestFullscreen) await target.requestFullscreen();
        else if (target.webkitRequestFullscreen) await target.webkitRequestFullscreen();
        else if (target.msRequestFullscreen) await target.msRequestFullscreen();
        else {
          pushFeedback('Fullscreen is not supported in this browser', 'warn', 2400);
          return;
        }
        const orient = screen.orientation as unknown as { lock?: (mode: string) => Promise<void> };
        orient?.lock?.('landscape').catch(() => {});
        pushFeedback('Fullscreen enabled (M or Esc to exit)', 'info', 1800);
      }
    } catch {
      pushFeedback('Fullscreen blocked by browser frame — press F11', 'warn', 2600);
    }
  }, [pushFeedback, unlockAudio]);

  // Boot 3D world, physics, traffic & synthesized engine sound once
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    const initial = settingsRef.current;
    const car = getCarById(initial.selectedCarId);

    const sound = new EngineSound();
    sound.setEngineType(car.engineType);
    sound.setCameraMode(initial.cameraMode);
    sound.setWeather(initial.weather);
    sound.setConfig(initial.soundEnabled, initial.soundVolume);
    soundRef.current = sound;

    const physics = new VehiclePhysics(
      car,
      initial.weather,
      initial.trafficSide,
      initial.steeringMode === 'lane-assist',
      {
        onStarterCrank: () => sound.playStarter(),
        onEngineStart: () => sound.playEngineCatch(),
        onStall: () => sound.playStall(),
        onGrind: () => {
          sound.playGearGrind();
          setGrindFlash(true);
          window.setTimeout(() => setGrindFlash(false), 320);
        },
        onShift: (_from, to) => sound.playShiftClick(to === 'N'),
        onCrash: (severity) => sound.playCrash(severity),
        onFeedback: (text, tone) => pushFeedback(text, tone),
      }
    );
    physicsRef.current = physics;

    const traffic = new TrafficManager();
    traffic.setDensity(initial.trafficDensity);
    trafficRef.current = traffic;

    const scene = new Scene3D(host, car, getPaintById(initial.paintId).hex, initial.weather);
    scene.initTraffic(traffic.vehicles);
    scene.setWeather(initial.weather);
    scene.setCameraMode(initial.cameraMode);
    sceneRef.current = scene;

    if ((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV) {
      (window as unknown as Record<string, unknown>).__game = {
        physics,
        scene,
        sound,
        traffic,
        inputs: inputsRef.current,
        findSectionZ,
        setCamera: (mode: CameraMode) => {
          setSettings((prev) => ({ ...prev, cameraMode: mode }));
          scene.setCameraMode(mode);
          sound.setCameraMode(mode);
        },
        setPaint: (paintId: string) => {
          setSettings((prev) => ({ ...prev, paintId }));
          scene.setCarColor(getPaintById(paintId).hex);
        },
        setEditingHud,
      };
    }

    const onResize = () => scene.handleResize();
    window.addEventListener('resize', onResize);

    let rafId = 0;
    let lastTime = performance.now();
    let hudSyncAccum = 0;

    const loop = (now: number) => {
      rafId = requestAnimationFrame(loop);
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const p = physicsRef.current;
      const sc = sceneRef.current;
      const tr = trafficRef.current;
      if (!p || !sc || !tr) return;

      if (!pausedRef.current) {
        const keys = keysRef.current;
        const ptr = pointerRef.current;
        const inp = inputsRef.current;

        // --- Smooth, non-sticking Clutch fusion ---
        const keyFullClutch = keys.has('ShiftLeft') || keys.has('ShiftRight');
        const keyHalfClutch = keys.has('KeyF') || keys.has('ControlLeft') || keys.has('ControlRight');

        if (ptr.clutchActive) {
          inp.clutch = ptr.clutchValue;
        } else if (keyFullClutch) {
          ptr.clutchStickyMouse = false;
          inp.clutch = Math.min(1, inp.clutch + dt * 16.0);
        } else if (keyHalfClutch) {
          ptr.clutchStickyMouse = false;
          const midBite = p.car.biteStart - 0.36 * (p.car.biteStart - p.car.biteEnd);
          inp.clutch += (midBite - inp.clutch) * Math.min(1, dt * 12);
        } else if (settingsRef.current.stickyMouseClutch && ptr.clutchStickyMouse) {
          inp.clutch = ptr.clutchValue;
        } else {
          // Always smoothly springs back to 0 when released — zero getting stuck!
          ptr.clutchStickyMouse = false;
          inp.clutch = Math.max(0, inp.clutch - dt * 2.25);
        }

        // --- Gas ---
        const keyGas = keys.has('KeyW') || keys.has('ArrowUp');
        if (ptr.gasActive) inp.gas = ptr.gasValue;
        else if (keyGas) inp.gas = Math.min(1, inp.gas + dt * 3.8);
        else inp.gas = Math.max(0, inp.gas - dt * 5.2);

        // --- Brake ---
        const keyBrake = keys.has('KeyS') || keys.has('ArrowDown');
        if (ptr.brakeActive) inp.brake = ptr.brakeValue;
        else if (keyBrake) inp.brake = Math.min(1, inp.brake + dt * 4.5);
        else inp.brake = Math.max(0, inp.brake - dt * 6.0);

        // --- Steering ---
        const keyLeft = keys.has('KeyA') || keys.has('ArrowLeft');
        const keyRight = keys.has('KeyD') || keys.has('ArrowRight');
        if (ptr.steerActive) {
          inp.steer = ptr.steerValue;
        } else if (keyLeft !== keyRight) {
          const dir = keyRight ? 1 : -1;
          const rate = inp.steer * dir < 0 ? 4.6 : 2.2;
          inp.steer = Math.max(-1, Math.min(1, inp.steer + dir * rate * dt));
        } else {
          const centring = 1.2 + Math.min(7, Math.abs(p.state.speedMs) * 0.45);
          inp.steer += (0 - inp.steer) * Math.min(1, dt * centring);
          if (Math.abs(inp.steer) < 0.002) inp.steer = 0;
        }

        p.update(dt, inp);
        tr.update(dt, p);
        soundRef.current?.update(p.state, inp.gas);
      } else {
        soundRef.current?.silenceAmbient();
      }

      sc.render(p.state, dt, p.trafficSide, tr.vehicles, inputsRef.current, p.car);

      hudSyncAccum += dt;
      if (hudSyncAccum >= 0.025) {
        hudSyncAccum = 0;
        const st = p.state;
        const inp = inputsRef.current;
        const secLabel = roadSectionLabel(st.z);
        const rKind = roadKindAt(st.z);

        if (secLabel !== lastSectionRef.current) {
          lastSectionRef.current = secLabel;
          pushFeedback(
            rKind === 'ghat'
              ? `Entering ${secLabel} — watch steep grades & bends`
              : `Entering ${secLabel}`,
            'info',
            3000
          );
        }

        setHud({
          rpm: st.rpm,
          gear: st.gear,
          speedKmh: st.speedKmh,
          biteMeter: st.biteMeter,
          clutchEngagement: st.clutchEngagement,
          inBiteZone: st.inBiteZone,
          engineRunning: st.engineRunning,
          cranking: st.cranking,
          stalled: st.stalled,
          clutchTemp: st.clutchTemp,
          slopePercent: st.slopePercent,
          tripM: st.tripM,
          fuelUsedL: st.fuelUsedL,
          elapsedSec: st.elapsedSec,
          sectionLabel: secLabel,
          roadKind: rKind,
          clutchInput: inp.clutch,
          brakeInput: inp.brake,
          gasInput: inp.gas,
          steerInput: p.laneAssist ? st.steerInput : inp.steer,
          handbrake: inp.handbrake,
          handbrakeDrag: st.handbrakeDrag,
          stickyMouseClutch: settingsRef.current.stickyMouseClutch && pointerRef.current.clutchStickyMouse,
        });
      }
    };

    rafId = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      sound.setHorn(false);
      scene.dispose();
      sound.dispose();
    };
  }, [pushFeedback]);

  // Sync live settings
  useEffect(() => {
    soundRef.current?.setConfig(settings.soundEnabled, settings.soundVolume);
  }, [settings.soundEnabled, settings.soundVolume]);

  useEffect(() => {
    sceneRef.current?.setCameraMode(settings.cameraMode);
    soundRef.current?.setCameraMode(settings.cameraMode);
  }, [settings.cameraMode]);

  useEffect(() => {
    sceneRef.current?.setCarColor(getPaintById(settings.paintId).hex);
  }, [settings.paintId]);

  useEffect(() => {
    sceneRef.current?.setWeather(settings.weather);
    soundRef.current?.setWeather(settings.weather);
    if (physicsRef.current) physicsRef.current.weather = settings.weather;
  }, [settings.weather]);

  useEffect(() => {
    trafficRef.current?.setDensity(settings.trafficDensity);
  }, [settings.trafficDensity]);

  useEffect(() => {
    if (physicsRef.current) physicsRef.current.laneAssist = settings.steeringMode === 'lane-assist';
  }, [settings.steeringMode]);

  useEffect(() => {
    if (!settings.stickyMouseClutch) {
      pointerRef.current.clutchStickyMouse = false;
    }
  }, [settings.stickyMouseClutch]);

  // Driving actions
  const handleStartStop = useCallback(() => {
    unlockAudio();
    const shiftHeld = keysRef.current.has('ShiftLeft') || keysRef.current.has('ShiftRight');
    const effClutch = shiftHeld ? Math.max(inputsRef.current.clutch, 1) : inputsRef.current.clutch;
    physicsRef.current?.triggerStartStop(effClutch);
  }, [unlockAudio]);

  const handleToggleHandbrake = useCallback(() => {
    unlockAudio();
    const next = !inputsRef.current.handbrake;
    inputsRef.current.handbrake = next;
    soundRef.current?.playHandbrake(next);
  }, [unlockAudio]);

  const handleRequestGear = useCallback(
    (target: Gear, forceShiftEvent = false): boolean => {
      unlockAudio();
      if (!physicsRef.current) return false;
      const shiftHeld =
        forceShiftEvent || keysRef.current.has('ShiftLeft') || keysRef.current.has('ShiftRight');
      const effClutch = shiftHeld ? Math.max(inputsRef.current.clutch, 1) : inputsRef.current.clutch;
      if (shiftHeld) inputsRef.current.clutch = Math.max(inputsRef.current.clutch, 0.85);
      return physicsRef.current.requestGear(target, effClutch, inputsRef.current.gas);
    },
    [unlockAudio]
  );

  const handleSelectCamera = useCallback(
    (mode: CameraMode) => {
      unlockAudio();
      const meta = CAMERA_OPTIONS.find((c) => c.id === mode) ?? CAMERA_OPTIONS[0];
      setSettings((prev) => ({ ...prev, cameraMode: mode }));
      setCamMenuOpen(false);
      pushFeedback(meta.hint ? `${meta.label} · ${meta.hint}` : meta.label, 'info', 2000);
    },
    [pushFeedback, unlockAudio]
  );

  const handleCycleCamera = useCallback(() => {
    const idx = CAMERA_OPTIONS.findIndex((c) => c.id === settingsRef.current.cameraMode);
    const next = CAMERA_OPTIONS[(idx + 1) % CAMERA_OPTIONS.length];
    handleSelectCamera(next.id);
  }, [handleSelectCamera]);

  const handleRecover = useCallback(() => {
    physicsRef.current?.recover();
    trafficRef.current?.reset();
    sceneRef.current?.resetLook();
    parkControls();
    setPaused(false);
    setCamMenuOpen(false);
    pushFeedback('Back in your lane. Handbrake on, neutral engaged.', 'info', 2800);
  }, [parkControls, pushFeedback]);

  const handleNewTrip = useCallback(() => {
    reseedRoad();
    physicsRef.current?.newTrip();
    trafficRef.current?.reset();
    sceneRef.current?.forceRoadRebuild();
    sceneRef.current?.resetLook();
    parkControls();
    lastSectionRef.current = roadSectionLabel(0);
    setPaused(false);
    setCamMenuOpen(false);
    pushFeedback('New randomized endless highway ready!', 'good', 2800);
  }, [parkControls, pushFeedback]);

  const handleJumpRoad = useCallback(
    (preset: '4-lane' | '6-lane' | '8-lane' | 'ghat') => {
      const z = findSectionZ(preset);
      physicsRef.current?.jumpTo(z);
      trafficRef.current?.reset();
      sceneRef.current?.forceRoadRebuild();
      sceneRef.current?.resetLook();
      parkControls();
      const label = roadSectionLabel(z);
      lastSectionRef.current = label;
      setPaused(false);
      setCamMenuOpen(false);
      pushFeedback(`Moved to ${label}`, 'info', 2600);
    },
    [parkControls, pushFeedback]
  );

  const handleHorn = useCallback((on: boolean) => {
    soundRef.current?.setHorn(on);
  }, []);

  const openMenu = useCallback(() => {
    const p = physicsRef.current;
    if (p) {
      const km = p.state.tripM / 1000;
      setTripSummary({
        km,
        seconds: p.state.elapsedSec,
        maxKmh: p.stats.maxSpeedKmh,
        kmPerL: p.state.fuelUsedL > 0.01 && km > 0.05 ? km / p.state.fuelUsedL : null,
        stalls: p.stats.stalls,
        collisions: p.stats.collisions,
        shifts: p.stats.totalShifts,
        sectionLabel: roadSectionLabel(p.state.z),
      });
    }
    soundRef.current?.setHorn(false);
    setCamMenuOpen(false);
    setEditingHud(false);
    setPaused(true);
  }, []);

  const handleUpdateSettings = useCallback(
    (patch: Partial<GameSettings>) => {
      const prev = settingsRef.current;
      const next = { ...prev, ...patch };

      if (patch.selectedCarId && patch.selectedCarId !== prev.selectedCarId) {
        const car = getCarById(patch.selectedCarId);
        next.paintId = patch.paintId ?? car.defaultPaintId;
        physicsRef.current?.recover(car);
        trafficRef.current?.reset();
        soundRef.current?.setEngineType(car.engineType);
        sceneRef.current?.setCarBadge(car.badge);
        parkControls();
      }

      if (patch.trafficSide && patch.trafficSide !== prev.trafficSide) {
        if (physicsRef.current) {
          physicsRef.current.trafficSide = patch.trafficSide;
          physicsRef.current.recover();
        }
        trafficRef.current?.reset();
        parkControls();
      }

      setSettings(next);
    },
    [parkControls]
  );

  // Canvas drag-to-look / 360° orbit handlers
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    unlockAudio();
    if (camMenuOpen) setCamMenuOpen(false);
    if (pausedRef.current || editingHud || lookDragRef.current.pointerId !== null) return;
    lookDragRef.current = { pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
    sceneRef.current?.setLookDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = lookDragRef.current;
    if (drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.lastX;
    const dy = e.clientY - drag.lastY;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    sceneRef.current?.addLookDelta(dx, dy);
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lookDragRef.current.pointerId !== e.pointerId) return;
    lookDragRef.current.pointerId = null;
    sceneRef.current?.setLookDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleCanvasWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (pausedRef.current || editingHud) return;
    sceneRef.current?.addZoomDelta(e.deltaY);
  };

  // Full keyboard + Numpad shifting (works seamlessly even when Shift temporarily toggles NumLock!)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        if (editingHud) setEditingHud(false);
        else if (camMenuOpen) setCamMenuOpen(false);
        else if (pausedRef.current) setPaused(false);
        else openMenu();
        return;
      }

      if (e.code === 'KeyM' && !e.repeat) {
        handleToggleFullscreen();
        return;
      }

      if (pausedRef.current || editingHud) return;
      unlockAudio();

      const focused = document.activeElement;
      if (focused instanceof HTMLElement && focused !== document.body) focused.blur();

      const isNumpad =
        e.code.startsWith('Numpad') || e.location === KeyboardEvent.DOM_KEY_LOCATION_NUMPAD;
      if (
        isNumpad ||
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Backspace'].includes(e.code)
      ) {
        e.preventDefault();
      }

      // Check gear keys (top-row 1–6, R, N AND Numpad 1–6, 0, . / -) FIRST before steering arrows!
      const requestedGear = resolveGearFromKey(e);
      if (requestedGear) {
        if (!e.repeat) {
          handleRequestGear(requestedGear, e.shiftKey);
        }
        return;
      }

      keysRef.current.add(e.code);

      if (e.repeat) return;
      if (e.code === 'KeyE') handleStartStop();
      else if (e.code === 'Space' || e.code === 'KeyP') handleToggleHandbrake();
      else if (e.code === 'KeyC') handleCycleCamera();
      else if (e.code === 'KeyV') setCamMenuOpen((o) => !o);
      else if (e.code === 'KeyH') handleHorn(true);
      else if (e.code === 'Backspace') handleRecover();
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
      // Extra guard for browsers emitting bare 'Shift' key release after Shift+Numpad combos
      if (e.key === 'Shift') {
        keysRef.current.delete('ShiftLeft');
        keysRef.current.delete('ShiftRight');
      }
      if (e.code === 'KeyH') handleHorn(false);
    };

    const onBlur = () => {
      keysRef.current.clear();
      pointerRef.current = freshPointerState();
      handleHorn(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    camMenuOpen,
    editingHud,
    handleCycleCamera,
    handleHorn,
    handleRecover,
    handleRequestGear,
    handleStartStop,
    handleToggleFullscreen,
    handleToggleHandbrake,
    openMenu,
    unlockAudio,
  ]);

  const getStandstillHint = (): string | null => {
    if (banner || editingHud) return null;
    if (hud.stalled) return 'Engine stalled. Hold Clutch (Shift) and press START (E)';
    if (!hud.engineRunning && !hud.cranking) return 'Tap START (E) to ignite the engine';
    if (Math.abs(hud.speedKmh) < 2) {
      if (hud.gear === 'N') {
        return hud.clutchInput < 0.48
          ? 'Hold Clutch (Shift), then press Numpad 1 or 1st gear'
          : 'Now press Numpad 1 (or tap 1 on the shifter)';
      }
      if (hud.handbrake) {
        return hud.slopePercent > 4
          ? 'Hill start: light gas, ease clutch slightly, then release (P)'
          : 'Release the handbrake (P / Space) to move off';
      }
      if (hud.clutchInput > currentCar.biteStart) {
        return 'Ease off Clutch slowly with gentle gas to move off';
      }
    }
    return null;
  };

  const standstillHint = getStandstillHint();
  const tripKm = hud.tripM / 1000;
  const kmPerL = hud.fuelUsedL > 0.01 && tripKm > 0.05 ? tripKm / hud.fuelUsedL : null;

  const hudButton =
    'hud-panel h-9 sm:h-10 rounded-xl flex items-center justify-center text-white hover:border-white/30 active:scale-95 transition-all cursor-pointer';

  return (
    <div
      ref={rootRef}
      className="relative w-full h-full overflow-hidden bg-neutral-950 select-none"
    >
      <div
        ref={canvasHostRef}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerUp}
        onWheel={handleCanvasWheel}
        onDoubleClick={() => sceneRef.current?.resetLook()}
        className="fixed inset-0 w-full h-full touch-none"
      />

      <div className="fixed inset-0 pointer-events-none">
        {/* ---------------- Top row ---------------- */}
        <div className="absolute top-0 inset-x-0 p-2.5 sm:p-4 flex items-start justify-between gap-2">
          <div className="relative z-30 flex flex-col items-start gap-2 max-sm:flex-row max-sm:items-center max-sm:w-full max-sm:justify-between">
            <div className="flex items-center gap-1.5 sm:gap-2 pointer-events-auto">
              {/* Camera picker dropdown */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    unlockAudio();
                    setCamMenuOpen((o) => !o);
                  }}
                  className={`${hudButton} px-2 sm:px-3 gap-1 ${
                    camMenuOpen ? 'border-amber-400/70 text-amber-300' : ''
                  }`}
                  title="Camera options (V to open · C to cycle)"
                  aria-label="Camera options"
                  aria-expanded={camMenuOpen}
                >
                  <Camera className="w-4 h-4 sm:w-[17px] sm:h-[17px]" />
                  <span className="hidden lg:inline text-[11px] font-bold tracking-wide">
                    {activeCameraMeta.shortLabel}
                  </span>
                  <ChevronDown
                    className={`w-3 h-3 opacity-80 transition-transform ${
                      camMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {camMenuOpen && (
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    className="hud-panel absolute left-0 top-full mt-2 w-[236px] sm:w-[258px] rounded-2xl p-2.5 z-40 border border-white/18 shadow-2xl space-y-2"
                    role="menu"
                    aria-label="Choose camera view"
                  >
                    <div>
                      <div className="text-[9px] font-extrabold uppercase tracking-wider text-amber-300/90 px-1 mb-1">
                        Interior Views
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {INTERIOR_CAMS.map((cam) => (
                          <button
                            key={cam.id}
                            type="button"
                            onClick={() => handleSelectCamera(cam.id)}
                            className={`py-1.5 px-1 rounded-xl text-[11px] font-bold transition-colors cursor-pointer ${
                              settings.cameraMode === cam.id
                                ? 'bg-amber-400 text-neutral-950 shadow-sm'
                                : 'bg-white/8 text-slate-200 hover:bg-white/16'
                            }`}
                          >
                            {cam.shortLabel}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="border-t border-white/10 pt-2">
                      <div className="text-[9px] font-extrabold uppercase tracking-wider text-slate-400 px-1 mb-1">
                        Exterior Views
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {EXTERIOR_CAMS.map((cam) => (
                          <button
                            key={cam.id}
                            type="button"
                            onClick={() => handleSelectCamera(cam.id)}
                            className={`py-1.5 px-1 rounded-xl text-[11px] font-bold transition-colors cursor-pointer ${
                              settings.cameraMode === cam.id
                                ? 'bg-amber-400 text-neutral-950 shadow-sm'
                                : 'bg-white/8 text-slate-200 hover:bg-white/16'
                            }`}
                          >
                            {cam.shortLabel}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="text-[10px] text-slate-400 px-1 pt-0.5 flex items-center justify-between">
                      <span>Drag screen to look / orbit</span>
                      <kbd className="px-1 rounded bg-white/10 font-mono-num text-slate-200">C</kbd>
                    </div>
                  </div>
                )}
              </div>

              {/* Maximize / Fullscreen button */}
              <button
                type="button"
                onClick={handleToggleFullscreen}
                className={`${hudButton} w-9 sm:w-10 ${
                  isFullscreen ? 'border-amber-400/65 text-amber-300' : 'text-slate-200'
                }`}
                title={isFullscreen ? 'Exit fullscreen (M)' : 'Maximize screen / Fullscreen (M)'}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Maximize screen'}
              >
                {isFullscreen ? (
                  <Minimize2 className="w-4 h-4 sm:w-[17px] sm:h-[17px]" />
                ) : (
                  <Maximize2 className="w-4 h-4 sm:w-[17px] sm:h-[17px]" />
                )}
              </button>

              {/* Move / Customize HUD Layout toggle */}
              <button
                type="button"
                onClick={() => {
                  setCamMenuOpen(false);
                  setEditingHud((e) => !e);
                }}
                className={`${hudButton} w-9 sm:w-10 ${
                  editingHud ? 'border-sky-400 bg-sky-500/25 text-sky-200' : 'text-slate-200'
                }`}
                title="Move / reposition HUD controls"
                aria-label="Move HUD layout"
                aria-pressed={editingHud}
              >
                <Move className="w-4 h-4 sm:w-[17px] sm:h-[17px]" />
              </button>

              <button
                type="button"
                onClick={openMenu}
                className={`${hudButton} w-9 sm:w-10`}
                title="Menu: trip, roads, car, controls (Esc)"
                aria-label="Pause and open menu"
              >
                <Pause className="w-4 h-4 sm:w-[17px] sm:h-[17px]" />
              </button>

              <button
                type="button"
                onClick={handleRecover}
                className={`${hudButton} w-9 sm:w-10 text-slate-200`}
                title="Put the car back in its lane (Backspace)"
                aria-label="Back to lane"
              >
                <LifeBuoy className="w-4 h-4 sm:w-[17px] sm:h-[17px]" />
              </button>

              <button
                type="button"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  unlockAudio();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  handleHorn(true);
                }}
                onPointerUp={() => handleHorn(false)}
                onPointerCancel={() => handleHorn(false)}
                onLostPointerCapture={() => handleHorn(false)}
                className={`${hudButton} hidden xs:flex sm:flex w-9 sm:w-10 text-slate-200 touch-none`}
                title="Horn (H)"
                aria-label="Horn"
              >
                <Megaphone className="w-4 h-4 sm:w-[17px] sm:h-[17px]" />
              </button>
            </div>

            {/* Draggable Trip Computer + Live Highway / Ghat Section Chip */}
            <DraggableHudItem
              id="trip"
              label="Trip"
              editing={editingHud}
              offset={hudOffsets.trip}
              onMove={handleMoveHudWidget}
            >
              <div className="hud-panel rounded-xl px-2.5 py-1.5 flex flex-col gap-1">
                <div className="flex items-center gap-2.5 sm:gap-3 font-mono-num">
                  <div className="leading-tight">
                    <div className="text-[8.5px] font-semibold tracking-wider text-slate-400">TRIP</div>
                    <div className="text-xs sm:text-sm font-extrabold text-white">
                      {tripKm < 100 ? tripKm.toFixed(2) : tripKm.toFixed(1)}
                      <span className="text-[9px] font-semibold text-slate-400 ml-0.5">km</span>
                    </div>
                  </div>
                  <div className="w-px h-5 bg-white/12 hidden sm:block" />
                  <div className="leading-tight hidden sm:block">
                    <div className="text-[8.5px] font-semibold tracking-wider text-slate-400">ECONOMY</div>
                    <div className="text-xs sm:text-sm font-extrabold text-white">
                      {kmPerL ? kmPerL.toFixed(1) : '—'}
                      <span className="text-[9px] font-semibold text-slate-400 ml-0.5">km/l</span>
                    </div>
                  </div>
                  <div className="w-px h-5 bg-white/12 hidden sm:block" />
                  <div className="leading-tight hidden sm:block">
                    <div className="text-[8.5px] font-semibold tracking-wider text-slate-400">TIME</div>
                    <div className="text-xs sm:text-sm font-extrabold text-white">
                      {formatClock(hud.elapsedSec)}
                    </div>
                  </div>
                </div>
                <div className="hidden sm:flex items-center gap-1.5 border-t border-white/10 pt-1">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      hud.roadKind === 'ghat' ? 'bg-amber-400' : 'bg-emerald-400'
                    }`}
                  />
                  <span className="text-[9px] font-extrabold tracking-[0.12em] text-slate-200 uppercase">
                    {hud.sectionLabel}
                  </span>
                </div>
              </div>
            </DraggableHudItem>
          </div>

          {/* Draggable Center Instrument Cluster */}
          <div className="absolute left-1/2 -translate-x-1/2 max-sm:top-[58px] sm:top-4 z-10 origin-top max-md:scale-[0.80] max-lg:scale-[0.88]">
            <DraggableHudItem
              id="cluster"
              label="Gauges"
              editing={editingHud}
              offset={hudOffsets.cluster}
              onMove={handleMoveHudWidget}
            >
              <TopCluster
                rpm={hud.rpm}
                maxRpm={currentCar.maxRpm}
                redlineRpm={currentCar.redlineRpm}
                gear={hud.gear}
                speedKmh={hud.speedKmh}
                biteMeter={hud.biteMeter}
                clutchEngagement={hud.clutchEngagement}
                inBiteZone={hud.inBiteZone}
                engineRunning={hud.engineRunning}
                cranking={hud.cranking}
                stalled={hud.stalled}
                clutchTemp={hud.clutchTemp}
                slopePercent={hud.slopePercent}
              />
            </DraggableHudItem>
          </div>

          {/* Draggable 6-Speed H-Shifter + Start / Handbrake */}
          <div className="z-10 origin-top-right max-md:scale-[0.82] max-sm:absolute max-sm:right-2.5 max-sm:top-[146px]">
            <DraggableHudItem
              id="shifter"
              label="Shifter"
              editing={editingHud}
              offset={hudOffsets.shifter}
              onMove={handleMoveHudWidget}
            >
              <HShifter
                gear={hud.gear}
                engineRunning={hud.engineRunning}
                cranking={hud.cranking}
                stalled={hud.stalled}
                handbrake={hud.handbrake}
                handbrakeDrag={hud.handbrakeDrag}
                grindFlash={grindFlash}
                onStartStop={handleStartStop}
                onToggleHandbrake={handleToggleHandbrake}
                onRequestGear={handleRequestGear}
              />
            </DraggableHudItem>
          </div>
        </div>

        {/* Floating Edit HUD Control Pill Bar */}
        {editingHud && (
          <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 pointer-events-auto">
            <div className="hud-panel rounded-2xl px-4 py-2.5 border border-sky-400/60 shadow-2xl flex items-center gap-3">
              <span className="text-xs font-bold text-sky-100 whitespace-nowrap">
                Drag any control to reposition
              </span>
              <button
                type="button"
                onClick={handleResetHudLayout}
                className="h-8 px-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-[11px] font-bold text-slate-200 flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
              <button
                type="button"
                onClick={() => setEditingHud(false)}
                className="h-8 px-3.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-neutral-950 text-[11px] font-extrabold flex items-center gap-1 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                Done
              </button>
            </div>
          </div>
        )}

        {/* ---------------- Bottom row ---------------- */}
        <div className="absolute bottom-0 inset-x-0 p-2 sm:p-4 flex items-end justify-between gap-1.5 sm:gap-3">
          <div className="flex items-end gap-2 sm:gap-3.5">
            <DraggableHudItem
              id="clutch"
              label="Clutch"
              editing={editingHud}
              offset={hudOffsets.clutch}
              onMove={handleMoveHudWidget}
            >
              <PedalSlider
                kind="clutch"
                value={hud.clutchInput}
                stickyHoldActive={hud.stickyMouseClutch}
                onChange={(val, pointerType) => {
                  unlockAudio();
                  pointerRef.current.clutchActive = true;
                  pointerRef.current.clutchValue = val;
                  if (pointerType === 'mouse' && settingsRef.current.stickyMouseClutch) {
                    pointerRef.current.clutchStickyMouse = val > 0.08;
                  } else {
                    pointerRef.current.clutchStickyMouse = false;
                  }
                }}
                onRelease={(pointerType) => {
                  pointerRef.current.clutchActive = false;
                  if (pointerType !== 'mouse' || !settingsRef.current.stickyMouseClutch) {
                    pointerRef.current.clutchStickyMouse = false;
                    pointerRef.current.clutchValue = 0;
                  }
                }}
              />
            </DraggableHudItem>

            {settings.steeringMode === 'manual' && (
              <DraggableHudItem
                id="wheel"
                label="Steering"
                editing={editingHud}
                offset={hudOffsets.wheel}
                onMove={handleMoveHudWidget}
              >
                <SteeringWheel
                  value={hud.steerInput}
                  size={settings.steeringSize}
                  onChange={(v) => {
                    unlockAudio();
                    pointerRef.current.steerActive = true;
                    pointerRef.current.steerValue = v;
                  }}
                  onRelease={() => {
                    pointerRef.current.steerActive = false;
                  }}
                />
              </DraggableHudItem>
            )}
          </div>

          <div className="flex-1 min-w-0 flex justify-center pb-1.5 max-sm:absolute max-sm:bottom-full max-sm:inset-x-0 max-sm:px-3 max-sm:pb-1">
            {banner ? (
              <div
                key={banner.id}
                role="status"
                className={`px-3.5 py-2 rounded-xl text-xs sm:text-[13px] font-bold text-center backdrop-blur-md border shadow-xl max-w-md ${
                  banner.tone === 'error'
                    ? 'bg-red-950/88 border-red-400/70 text-red-200'
                    : banner.tone === 'warn'
                      ? 'bg-amber-950/88 border-amber-400/70 text-amber-200'
                      : banner.tone === 'good'
                        ? 'bg-emerald-950/88 border-emerald-400/70 text-emerald-200'
                        : 'bg-neutral-900/85 border-white/15 text-slate-100'
                }`}
              >
                {banner.text}
              </div>
            ) : standstillHint ? (
              <div className="px-3.5 py-1.5 rounded-xl bg-neutral-950/76 border border-white/12 text-[11px] sm:text-xs font-semibold text-slate-200 text-center backdrop-blur-md max-w-md">
                {standstillHint}
              </div>
            ) : null}
          </div>

          <div className="flex items-end gap-1.5 sm:gap-2.5">
            <DraggableHudItem
              id="brake"
              label="Brake"
              editing={editingHud}
              offset={hudOffsets.brake}
              onMove={handleMoveHudWidget}
            >
              <PedalSlider
                kind="brake"
                value={hud.brakeInput}
                onChange={(val) => {
                  unlockAudio();
                  pointerRef.current.brakeActive = true;
                  pointerRef.current.brakeValue = val;
                }}
                onRelease={() => {
                  pointerRef.current.brakeActive = false;
                  pointerRef.current.brakeValue = 0;
                }}
              />
            </DraggableHudItem>
            <DraggableHudItem
              id="gas"
              label="Gas"
              editing={editingHud}
              offset={hudOffsets.gas}
              onMove={handleMoveHudWidget}
            >
              <PedalSlider
                kind="gas"
                value={hud.gasInput}
                onChange={(val) => {
                  unlockAudio();
                  pointerRef.current.gasActive = true;
                  pointerRef.current.gasValue = val;
                }}
                onRelease={() => {
                  pointerRef.current.gasActive = false;
                  pointerRef.current.gasValue = 0;
                }}
              />
            </DraggableHudItem>
          </div>
        </div>
      </div>

      {paused && (
        <PauseModal
          settings={settings}
          trip={tripSummary}
          onResume={() => setPaused(false)}
          onRecover={handleRecover}
          onNewTrip={handleNewTrip}
          onJumpRoad={handleJumpRoad}
          onEditHud={() => {
            setPaused(false);
            setEditingHud(true);
          }}
          onResetHud={handleResetHudLayout}
          onUpdateSettings={handleUpdateSettings}
        />
      )}
    </div>
  );
}

export default App;
