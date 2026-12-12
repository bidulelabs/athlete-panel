'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  AlertTriangle,
  Bike,
  Bluetooth,
  BluetoothConnected,
  BluetoothOff,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  Button,
  PageHeader,
  localDate,
  useWorkspace,
  type ExtensionSelection,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { TrainerCueAudio } from './audio';
import {
  PowerTargetGauge,
  ResistanceModeCard,
  SLOPE_PRESETS,
  WorkoutProfileChart,
  formatClock,
  formatGrade,
  gradeFeelLabel,
  type LoadReleaseState,
} from './cockpit-parts';
import {
  MAX_BIAS_PERCENT,
  MIN_BIAS_PERCENT,
  RollingPowerWindow,
  adjustBias,
  adjustQuickWatts,
  adjustSlope,
  createSessionState,
  currentSegment,
  jumpToSegment,
  nextSegment,
  nextUpcomingSegment,
  pauseSession,
  plannedCursorSeconds,
  previousSegment,
  resetBias,
  resetSession,
  resolveActiveCommand,
  resumeSession,
  selectResistanceMode,
  setBandUseErg,
  setQuickMode,
  setSlope,
  tickSession,
  toggleBailout,
  toggleBandErg,
  type TrainerSessionState,
} from './engine';
import {
  DEFAULT_QUICK_ERG_WATTS,
  buildTrainerPlan,
  createQuickErgPlan,
  isCyclingWorkout,
  listCyclingWorkouts,
  normalizeFtp,
  resolveSegmentTarget,
  workoutCalendarHref,
} from './timeline';
import {
  WebBluetoothTrainerTransport,
  isWebBluetoothSupported,
  type TrainerDeviceInfo,
  type TrainerTelemetry,
  type TrainerTransport,
} from './transport';
import './trainer.css';

const QUICK_SELECTION = '__quick__';
const ERG_FIRST_STORAGE_KEY = 'athlete-panel-trainer-erg-first';

type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

interface WakeLockSentinelLike {
  released: boolean;
  release(): Promise<void>;
}

function readWorkoutQueryParam(): string | null {
  if (typeof window === 'undefined') return null;
  const value = new URLSearchParams(window.location.search).get('workout');
  return value && value.trim() ? value.trim() : null;
}

function readStoredErgFirstPref(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const saved = window.localStorage.getItem(ERG_FIRST_STORAGE_KEY);
    return saved === null ? true : saved !== 'false';
  } catch {
    return true;
  }
}

function defaultQuickWattsForFtp(ftp: number | null | undefined): number {
  const valid = normalizeFtp(ftp);
  if (valid === null) return DEFAULT_QUICK_ERG_WATTS;
  return Math.max(60, Math.round((valid * 0.65) / 5) * 5);
}

function buildRiderHint(
  session: TrainerSessionState,
  previewCommand: ReturnType<typeof resolveActiveCommand>,
  connected: boolean,
  controlLost: boolean,
  loadReleaseState: LoadReleaseState,
  powerControlSupported: boolean,
  slopeControlSupported: boolean,
): string {
  if (session.status === 'paused') {
    if (!connected) {
      return 'Paused — timer stopped. Connect a trainer to drive live resistance.';
    }
    if (controlLost) {
      return 'Paused — trainer control was taken by another app. Reclaim control or disconnect to release flywheel load.';
    }
    if (loadReleaseState === 'released') {
      return 'Paused — flywheel load released to 0.0% so you can coast freely.';
    }
    if (loadReleaseState === 'releasing') {
      return 'Paused — releasing flywheel load…';
    }
    if (loadReleaseState === 'failed') {
      return 'Paused — trainer did not confirm load release. Resistance may still be held; retry release or disconnect.';
    }
    return 'Paused — flywheel load release has not been confirmed yet. Disconnect if resistance is still held.';
  }
  const seg = currentSegment(session);
  const scale = session.biasPercent / 100;
  const band =
    seg?.effort.kind === 'band'
      ? {
          min: Math.max(1, Math.round(seg.effort.minWatts * scale)),
          max: Math.max(1, Math.round(seg.effort.maxWatts * scale)),
        }
      : null;

  if (previewCommand?.mode === 'erg') {
    if (session.plan.kind === 'quick') {
      return `ERG holds ${previewCommand.watts} W automatically. Stay in one gear (Zwift Cog ready) and nudge watts with ±5 W / ±10 W.`;
    }
    if (band) {
      return `ERG holds ${previewCommand.watts} W (midpoint of ${band.min}–${band.max} W). No shifting needed — use ±5% to nudge within range.`;
    }
    return `ERG holds ${previewCommand.watts} W automatically regardless of gear. Keep cadence steady; switch to Slope anytime if legs fade.`;
  }

  const grade = previewCommand?.gradePercent ?? session.slopePercent;
  const feel = gradeFeelLabel(grade).toLowerCase();
  if (connected && !slopeControlSupported) {
    return powerControlSupported
      ? 'This trainer does not advertise FTMS simulation or resistance control — ERG load is released so you can spin freely, or switch back to ERG.'
      : 'This trainer does not advertise FTMS ERG, simulation, or resistance control — live telemetry only.';
  }
  if (connected && !powerControlSupported) {
    if (band) {
      return `Trainer supports Slope mode only — simulating ${formatGrade(grade)} (${feel}). Pace yourself inside ${band.min}–${band.max} W.`;
    }
    return `Trainer supports Slope mode only — simulating ${formatGrade(grade)} (${feel}). Shift gears or tap grade presets below.`;
  }
  if (session.bailoutToSlope) {
    return `ERG paused — riding Slope at ${formatGrade(grade)} (${feel}). Tap a flatter preset or shift down to recover, then return to ERG.`;
  }
  if (band) {
    return `Simulating ${formatGrade(grade)} (${feel}). Shift gears or tap grade buttons to pace yourself inside ${band.min}–${band.max} W.`;
  }
  return `Simulating ${formatGrade(grade)} (${feel}). Shift gears—or tap the grade buttons/presets below if using a Zwift Cog.`;
}

export default function TrainerPage({ data }: PluginPageProps) {
  const { envelope, navigate } = useWorkspace();
  const ftp = normalizeFtp(data.profile?.ftpWatts);
  const today = localDate(new Date(), data.profile?.timezone);
  const cyclingWorkouts = useMemo(() => listCyclingWorkouts(data, today), [data, today]);
  const zwoEnabled = envelope.plugins.some(
    (plugin) => plugin.id === 'cycling-zwo-export' && plugin.enabled,
  );

  const [bluetoothSupported, setBluetoothSupported] = useState(true);
  const [preferErgForBands, setPreferErgForBands] = useState(true);
  const [showExplainer, setShowExplainer] = useState(false);

  useEffect(() => {
    setBluetoothSupported(isWebBluetoothSupported());
    const storedPref = readStoredErgFirstPref();
    setPreferErgForBands(storedPref);
    setSession((prev) => setBandUseErg(prev, storedPref));
  }, []);

  const [selectionId, setSelectionId] = useState<string>(() => {
    const fromQuery = readWorkoutQueryParam();
    if (fromQuery) return fromQuery;
    return QUICK_SELECTION;
  });

  useEffect(() => {
    const syncFromLocation = () => {
      const fromQuery = readWorkoutQueryParam();
      if (fromQuery) setSelectionId(fromQuery);
    };
    window.addEventListener('popstate', syncFromLocation);
    return () => window.removeEventListener('popstate', syncFromLocation);
  }, []);

  const selectedWorkout = useMemo(
    () =>
      selectionId === QUICK_SELECTION
        ? undefined
        : data.workouts.find((workout) => workout.id === selectionId && isCyclingWorkout(workout)),
    [data.workouts, selectionId],
  );

  const planAnalysis = useMemo(() => {
    if (selectionId === QUICK_SELECTION) {
      return {
        ok: true as const,
        plan: createQuickErgPlan(defaultQuickWattsForFtp(ftp), 'erg'),
      };
    }
    if (!selectedWorkout) {
      return {
        ok: false as const,
        issues: [
          {
            path: 'workout',
            message:
              'That cycling workout is not in the loaded workspace. Choose another workout below or switch to Quick ERG mode.',
          },
        ],
      };
    }
    return buildTrainerPlan(selectedWorkout, ftp);
  }, [ftp, selectedWorkout, selectionId]);

  const activePlan = planAnalysis.ok ? planAnalysis.plan : null;

  const [session, setSession] = useState<TrainerSessionState>(() =>
    createSessionState(activePlan ?? createQuickErgPlan(defaultQuickWattsForFtp(ftp), 'erg'), {
      quickWatts: defaultQuickWattsForFtp(ftp),
      bandUseErg: true,
    }),
  );

  const loadedPlanKeyRef = useRef<string>(
    `${selectionId}:${ftp ?? 'none'}:${selectedWorkout ? selectedWorkout.revision : 'missing'}:${planAnalysis.ok ? 'ok' : 'invalid'}`,
  );
  useEffect(() => {
    const nextKey = `${selectionId}:${ftp ?? 'none'}:${selectedWorkout ? selectedWorkout.revision : 'missing'}:${planAnalysis.ok ? 'ok' : 'invalid'}`;
    if (nextKey === loadedPlanKeyRef.current) return;
    loadedPlanKeyRef.current = nextKey;
    if (activePlan) {
      setSession(
        createSessionState(activePlan, {
          quickWatts: defaultQuickWattsForFtp(ftp),
          bandUseErg: preferErgForBands,
        }),
      );
    } else {
      // Stop any running ride immediately when switching to an unloadable workout.
      setSession((prev) => resetSession(prev));
    }
  }, [activePlan, ftp, planAnalysis.ok, preferErgForBands, selectedWorkout, selectionId]);

  const transportRef = useRef<TrainerTransport | null>(null);
  const audioRef = useRef<TrainerCueAudio | null>(null);
  const powerSmootherRef = useRef(new RollingPowerWindow(3000));
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);

  const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');
  const [reconnectInfo, setReconnectInfo] = useState<{
    attempt: number;
    maxAttempts: number;
  } | null>(null);
  const [device, setDevice] = useState<TrainerDeviceInfo | null>(null);
  const [controlLost, setControlLost] = useState(false);
  const [notice, setNotice] = useState<{
    tone: 'info' | 'warning' | 'danger';
    text: string;
  } | null>(null);
  const [muted, setMuted] = useState(false);
  const [dispatchNonce, setDispatchNonce] = useState(0);
  const [loadReleaseState, setLoadReleaseState] = useState<LoadReleaseState>('idle');
  const [targetWriteFailed, setTargetWriteFailed] = useState(false);
  const dispatchGenRef = useRef(0);
  const [telemetry, setTelemetry] = useState<TrainerTelemetry & { power3sWatts: number | null }>({
    powerWatts: null,
    power3sWatts: null,
    cadenceRpm: null,
    speedKph: null,
    heartRateBpm: null,
    timestampMs: 0,
  });

  const getTransport = useCallback((): TrainerTransport => {
    if (!transportRef.current) {
      transportRef.current = new WebBluetoothTrainerTransport();
    }
    return transportRef.current;
  }, []);

  const getAudio = useCallback((): TrainerCueAudio => {
    if (!audioRef.current) {
      audioRef.current = new TrainerCueAudio();
    }
    return audioRef.current;
  }, []);

  const pushCommandToTrainer = useCallback(
    (command: ReturnType<typeof resolveActiveCommand>) => {
      const transport = transportRef.current;
      if (!transport || connectionState !== 'connected') return;
      const gen = ++dispatchGenRef.current;
      setTargetWriteFailed(false);
      if (!command) {
        setLoadReleaseState('releasing');
        void transport
          .releaseLoad()
          .then((acknowledged) => {
            if (dispatchGenRef.current !== gen) return;
            if (acknowledged) {
              setLoadReleaseState('released');
            } else {
              lastDispatchedSignatureRef.current = null;
              setLoadReleaseState('idle');
            }
          })
          .catch((err: unknown) => {
            if (dispatchGenRef.current !== gen) return;
            lastDispatchedSignatureRef.current = null;
            setLoadReleaseState('failed');
            setNotice({
              tone: 'danger',
              text:
                err instanceof Error
                  ? `${err.message} Trainer resistance may still be held.`
                  : 'Unable to release trainer load. Trainer resistance may still be held.',
            });
          });
        return;
      }
      setLoadReleaseState('idle');
      const promise =
        command.mode === 'erg'
          ? transport.setTargetPower(command.watts)
          : transport.setSimulationGrade(command.gradePercent);
      void promise
        .then(() => {
          if (dispatchGenRef.current !== gen) return;
          setTargetWriteFailed(false);
        })
        .catch((err: unknown) => {
          if (dispatchGenRef.current !== gen) return;
          lastDispatchedSignatureRef.current = null;
          setTargetWriteFailed(true);
          setNotice({
            tone: 'warning',
            text: err instanceof Error ? err.message : 'Unable to send target to trainer.',
          });
        });
    },
    [connectionState],
  );

  // Subscribe to transport events and release load safely on unmount or pagehide.
  useEffect(() => {
    const transport = getTransport();
    const unsubscribe = transport.subscribe((event) => {
      if (event.type === 'connected') {
        setConnectionState('connected');
        setReconnectInfo(null);
        setDevice(event.device);
        setControlLost(false);
        setLoadReleaseState('idle');
        setTargetWriteFailed(false);
        if (!event.device.powerTargetSupported) {
          setSession((prev) =>
            prev.plan.kind === 'quick'
              ? setQuickMode(prev, 'slope')
              : selectResistanceMode(prev, 'slope'),
          );
          setNotice({
            tone: 'info',
            text: `${event.device.name} does not advertise FTMS ERG power control — switched to Slope mode.`,
          });
        } else {
          setNotice(null);
        }
      } else if (event.type === 'reconnecting') {
        setConnectionState('reconnecting');
        setLoadReleaseState('idle');
        setTargetWriteFailed(false);
        setReconnectInfo({ attempt: event.attempt, maxAttempts: event.maxAttempts });
      } else if (event.type === 'reconnected') {
        setConnectionState('connected');
        setReconnectInfo(null);
        setDevice(event.device);
        setControlLost(false);
        setLoadReleaseState('idle');
        setTargetWriteFailed(false);
        lastDispatchedSignatureRef.current = null;
        setDispatchNonce((n) => n + 1);
        if (!event.device.powerTargetSupported) {
          setSession((prev) =>
            prev.plan.kind === 'quick'
              ? setQuickMode(prev, 'slope')
              : selectResistanceMode(prev, 'slope'),
          );
        }
        setNotice({
          tone: 'info',
          text: event.device.powerTargetSupported
            ? `Reconnected to ${event.device.name}. Press Resume when ready.`
            : `Reconnected to ${event.device.name} (Slope mode only). Press Resume when ready.`,
        });
      } else if (event.type === 'reconnect-failed') {
        setConnectionState('disconnected');
        setReconnectInfo(null);
        setDevice(null);
        setControlLost(false);
        setLoadReleaseState('idle');
        setTargetWriteFailed(false);
        setNotice({ tone: 'danger', text: event.reason });
      } else if (event.type === 'disconnected') {
        setConnectionState('disconnected');
        setControlLost(false);
        setLoadReleaseState('idle');
        setTargetWriteFailed(false);
        powerSmootherRef.current.clear();
        setTelemetry((prev) => ({
          ...prev,
          powerWatts: null,
          power3sWatts: null,
          cadenceRpm: null,
          speedKph: null,
          heartRateBpm: null,
        }));
        if (!event.intentional) {
          setSession((prev) => pauseSession(prev, Date.now()));
          setNotice({
            tone: 'warning',
            text: event.reason
              ? `${event.reason} Session paused automatically.`
              : 'Trainer disconnected. Session paused automatically.',
          });
        } else {
          setDevice(null);
          setReconnectInfo(null);
        }
      } else if (event.type === 'telemetry') {
        const nextPower3s =
          event.data.powerWatts !== null
            ? powerSmootherRef.current.push(event.data.powerWatts, event.data.timestampMs)
            : powerSmootherRef.current.average(event.data.timestampMs);
        setTelemetry({ ...event.data, power3sWatts: nextPower3s });
        // Live ~1 Hz BLE notifications also advance wall-clock timers if a hidden tab throttles setInterval.
        const now = Date.now();
        setSession((prev) => {
          if (
            prev.status !== 'running' ||
            (prev.lastTickMs !== null && now - prev.lastTickMs < 200)
          ) {
            return prev;
          }
          const { state: next, cues } = tickSession(prev, now);
          if (cues.length > 0) {
            const audio = getAudio();
            for (const cue of cues) audio.play(cue);
          }
          return next;
        });
      } else if (event.type === 'control-lost') {
        setControlLost(true);
        setLoadReleaseState('idle');
        setTargetWriteFailed(false);
      } else if (event.type === 'error') {
        setNotice({ tone: 'danger', text: event.message });
      }
    });

    const onPageHide = () => {
      void transport.disconnect().catch(() => {});
    };
    window.addEventListener('pagehide', onPageHide);

    return () => {
      window.removeEventListener('pagehide', onPageHide);
      unsubscribe();
      void transport.disconnect().catch(() => {});
      audioRef.current?.dispose();
    };
  }, [getAudio, getTransport]);

  // 250 ms wall-clock ticker while running plus immediate catch-up on visibilitychange.
  useEffect(() => {
    if (session.status !== 'running') return;
    const tick = () => {
      const now = Date.now();
      setSession((prev) => {
        const { state: next, cues } = tickSession(prev, now);
        if (cues.length > 0) {
          const audio = getAudio();
          for (const cue of cues) audio.play(cue);
        }
        return next;
      });
    };
    const interval = window.setInterval(tick, 250);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [getAudio, session.status]);

  // Keep trainer synchronized with active command (ERG watts, ramps, slope, or load release).
  const powerControlSupported = !device || device.powerTargetSupported;
  const rawResolvedCommand = activePlan ? resolveActiveCommand(session) : null;
  const resolvedCommand =
    rawResolvedCommand?.mode === 'erg' && !powerControlSupported
      ? { mode: 'slope' as const, gradePercent: session.slopePercent }
      : rawResolvedCommand;
  const commandSignature = resolvedCommand
    ? resolvedCommand.mode === 'erg'
      ? `erg:${resolvedCommand.watts}`
      : `slope:${resolvedCommand.gradePercent.toFixed(1)}`
    : 'release';
  const activeCommand = useMemo<ReturnType<typeof resolveActiveCommand>>(() => {
    if (commandSignature === 'release') return null;
    if (commandSignature.startsWith('erg:')) {
      return { mode: 'erg', watts: Number(commandSignature.slice(4)) };
    }
    return { mode: 'slope', gradePercent: Number(commandSignature.slice(6)) };
  }, [commandSignature]);
  const lastDispatchedSignatureRef = useRef<string | null>(null);

  useEffect(() => {
    if (connectionState !== 'connected' || controlLost) {
      lastDispatchedSignatureRef.current = null;
      return;
    }
    if (lastDispatchedSignatureRef.current === commandSignature) return;
    lastDispatchedSignatureRef.current = commandSignature;
    pushCommandToTrainer(activeCommand);
  }, [
    activeCommand,
    commandSignature,
    connectionState,
    controlLost,
    dispatchNonce,
    pushCommandToTrainer,
  ]);

  // Screen Wake Lock while actively riding.
  useEffect(() => {
    const wakeLockApi = (
      navigator as unknown as {
        wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
      }
    ).wakeLock;
    if (!wakeLockApi) return;

    let cancelled = false;
    let pendingRequest = false;

    const releaseSentinel = async (sentinel: WakeLockSentinelLike | null) => {
      if (sentinel && !sentinel.released) {
        try {
          await sentinel.release();
        } catch {
          // Ignore release failures.
        }
      }
    };

    const release = async () => {
      const current = wakeLockRef.current;
      wakeLockRef.current = null;
      await releaseSentinel(current);
    };

    const acquire = async () => {
      if (cancelled || pendingRequest) return;
      if (wakeLockRef.current && !wakeLockRef.current.released) return;
      pendingRequest = true;
      try {
        const sentinel = await wakeLockApi.request('screen');
        if (cancelled) {
          await releaseSentinel(sentinel);
          return;
        }
        if (
          wakeLockRef.current &&
          !wakeLockRef.current.released &&
          wakeLockRef.current !== sentinel
        ) {
          await releaseSentinel(wakeLockRef.current);
        }
        wakeLockRef.current = sentinel;
      } catch {
        // Wake lock can fail silently on unsupported platforms or battery saver.
      } finally {
        pendingRequest = false;
      }
    };

    if (session.status === 'running') {
      void acquire();
      const onVisibility = () => {
        if (document.visibilityState === 'visible') void acquire();
      };
      document.addEventListener('visibilitychange', onVisibility);
      return () => {
        cancelled = true;
        document.removeEventListener('visibilitychange', onVisibility);
        void release();
      };
    }
    void release();
    return () => {
      cancelled = true;
    };
  }, [session.status]);

  // Guard against accidental tab close while riding.
  useEffect(() => {
    const activeRide =
      session.status === 'running' || (session.totalElapsedMs > 0 && session.status === 'paused');
    if (!activeRide) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [session.status, session.totalElapsedMs]);

  const handleSelectWorkout = useCallback((nextId: string) => {
    setSelectionId(nextId);
    const nextUrl =
      nextId === QUICK_SELECTION ? '/trainer' : `/trainer?workout=${encodeURIComponent(nextId)}`;
    window.history.replaceState(null, '', nextUrl);
  }, []);

  const handleToggleErgPref = useCallback(() => {
    setPreferErgForBands((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(ERG_FIRST_STORAGE_KEY, String(next));
      } catch {
        // Storage may be unavailable in private windows.
      }
      setSession((current) => setBandUseErg(current, next));
      return next;
    });
  }, []);

  const handleConnect = useCallback(async () => {
    setNotice(null);
    setConnectionState('connecting');
    try {
      const info = await getTransport().connect();
      setDevice(info);
      setConnectionState('connected');
      lastDispatchedSignatureRef.current = null;
    } catch (err: unknown) {
      setConnectionState('disconnected');
      const isCancelled =
        err instanceof DOMException && (err.name === 'NotFoundError' || err.name === 'AbortError');
      if (isCancelled) {
        setNotice({ tone: 'info', text: 'No trainer selected.' });
      } else {
        setNotice({
          tone: 'danger',
          text: err instanceof Error ? err.message : 'Unable to connect to trainer.',
        });
      }
    }
  }, [getTransport]);

  const handleDisconnect = useCallback(async () => {
    setSession((prev) => pauseSession(prev, Date.now()));
    await getTransport().disconnect();
    setNotice(null);
  }, [getTransport]);

  const handleReclaimControl = useCallback(async () => {
    try {
      await getTransport().reclaimControl();
      setControlLost(false);
      lastDispatchedSignatureRef.current = null;
      setDispatchNonce((n) => n + 1);
      setNotice({ tone: 'info', text: 'Trainer control reclaimed.' });
    } catch (err: unknown) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Could not reclaim trainer control.',
      });
    }
  }, [getTransport]);

  const handleTogglePlay = useCallback(() => {
    getAudio().unlock();
    const now = Date.now();
    setSession((prev) =>
      prev.status === 'running' ? pauseSession(prev, now) : resumeSession(prev, now),
    );
  }, [getAudio]);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      getAudio().muted = next;
      return next;
    });
  }, [getAudio]);

  const segment = currentSegment(session);
  const upcoming = nextUpcomingSegment(session);

  // Keyboard shortcuts for desktop cockpit use.
  useEffect(() => {
    if (!activePlan) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const isInteractiveControl = Boolean(
        target?.closest('button, a, summary, [role="button"], [role="link"]'),
      );

      if (event.code === 'Space') {
        if (isInteractiveControl) return;
        event.preventDefault();
        handleTogglePlay();
      } else if (event.key === 'e' || event.key === 'E') {
        if (!powerControlSupported) return;
        event.preventDefault();
        setSession((prev) => {
          const seg = currentSegment(prev);
          if (prev.plan.kind === 'quick') {
            return setQuickMode(prev, prev.quickMode === 'erg' ? 'slope' : 'erg');
          }
          if (seg?.effort.kind === 'band' && !prev.bailoutToSlope) {
            return toggleBandErg(prev);
          }
          return toggleBailout(prev);
        });
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        setSession((prev) =>
          prev.plan.kind === 'quick'
            ? prev.quickMode === 'erg' && powerControlSupported
              ? adjustQuickWatts(prev, 5)
              : adjustSlope(prev, 0.5)
            : adjustBias(prev, 5),
        );
      } else if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        setSession((prev) =>
          prev.plan.kind === 'quick'
            ? prev.quickMode === 'erg' && powerControlSupported
              ? adjustQuickWatts(prev, -5)
              : adjustSlope(prev, -0.5)
            : adjustBias(prev, -5),
        );
      } else if (event.key === '0') {
        event.preventDefault();
        setSession((prev) => resetBias(prev));
      } else if (event.key === '[') {
        event.preventDefault();
        setSession((prev) => previousSegment(prev, Date.now()));
      } else if (event.key === ']') {
        event.preventDefault();
        setSession((prev) => nextSegment(prev, Date.now()));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activePlan, handleTogglePlay, powerControlSupported]);

  const openRoute = (href: string) => (event: ReactMouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    navigate(href);
  };

  // Derive preview target even while idle/paused so the athlete sees what starts on Play.
  const previewCommand = useMemo(() => {
    if (activeCommand) return activeCommand;
    if (!segment) return null;
    const rawPreview =
      session.plan.kind === 'quick'
        ? session.quickMode === 'slope' || session.bailoutToSlope
          ? { mode: 'slope' as const, gradePercent: session.slopePercent }
          : {
              mode: 'erg' as const,
              watts: Math.max(1, Math.round(session.quickWatts * (session.biasPercent / 100))),
            }
        : resolveSegmentTarget(segment, session.segmentElapsedMs / 1000, {
            biasPercent: session.biasPercent,
            bailoutToSlope: session.bailoutToSlope,
            bandUseErg: session.bandUseErg,
            slopePercent: session.slopePercent,
          });
    if (rawPreview?.mode === 'erg' && !powerControlSupported) {
      return { mode: 'slope' as const, gradePercent: session.slopePercent };
    }
    return rawPreview;
  }, [activeCommand, powerControlSupported, segment, session]);

  const intervalDisplay = useMemo(() => {
    if (!segment) return { value: '00:00', sub: 'No segment' };
    if (segment.durationSeconds === null) {
      return {
        value: formatClock(session.segmentElapsedMs / 1000),
        sub:
          session.plan.kind === 'quick'
            ? 'Elapsed · Quick session'
            : 'Elapsed · Open lap (press Next)',
      };
    }
    const remaining = Math.max(
      0,
      Math.ceil(segment.durationSeconds - session.segmentElapsedMs / 1000),
    );
    const totalRemaining =
      session.plan.timedTotalSeconds > 0
        ? Math.max(0, Math.ceil(session.plan.timedTotalSeconds - plannedCursorSeconds(session)))
        : null;
    return {
      value: formatClock(remaining),
      sub:
        totalRemaining !== null
          ? `Elapsed ${formatClock(session.totalElapsedMs / 1000)} · Left ${formatClock(totalRemaining)}`
          : `Elapsed ${formatClock(session.totalElapsedMs / 1000)}`,
    };
  }, [segment, session]);

  const activeMode: 'erg' | 'slope' = previewCommand?.mode === 'slope' ? 'slope' : 'erg';
  const ergAvailable =
    powerControlSupported && (session.plan.kind === 'quick' || segment?.effort.kind !== 'free');
  const ergUnavailableReason = !powerControlSupported
    ? 'Trainer does not advertise FTMS ERG power control'
    : undefined;
  const bandEffort = segment?.effort.kind === 'band' ? segment.effort : null;
  const backToWorkoutHref = selectedWorkout ? workoutCalendarHref(selectedWorkout, data) : null;
  const isConnected = connectionState === 'connected';
  const slopeControlSupported =
    !device || device.simulationSupported || Boolean(device.features?.resistanceTargetSupported);
  const riderHint = buildRiderHint(
    session,
    previewCommand,
    isConnected,
    controlLost,
    loadReleaseState,
    powerControlSupported,
    slopeControlSupported,
  );
  const handleRetryDispatch = useCallback(() => {
    setNotice(null);
    setTargetWriteFailed(false);
    lastDispatchedSignatureRef.current = null;
    setDispatchNonce((n) => n + 1);
  }, []);

  return (
    <div className="trainer-page">
      <PageHeader
        title="Smart trainer"
        description="Control an FTMS Bluetooth trainer (e.g. KICKR CORE) in ERG or slope mode."
        actions={
          <div className="trainer-header-actions">
            <span
              className="trainer-status-pill"
              data-state={connectionState}
              role="status"
              aria-live="polite"
            >
              <span className="trainer-status-dot" aria-hidden="true" />
              {connectionState === 'connected'
                ? `Connected · ${device?.name ?? 'FTMS Trainer'}`
                : connectionState === 'connecting'
                  ? 'Connecting…'
                  : connectionState === 'reconnecting'
                    ? `Reconnecting (${reconnectInfo?.attempt ?? 1}/${reconnectInfo?.maxAttempts ?? 4})…`
                    : 'Not connected'}
            </span>
            {connectionState === 'connected' || connectionState === 'reconnecting' ? (
              <Button type="button" variant="outline" onClick={() => void handleDisconnect()}>
                <BluetoothOff size={16} />
                Disconnect
              </Button>
            ) : (
              <Button
                type="button"
                disabled={!bluetoothSupported || connectionState === 'connecting'}
                onClick={() => void handleConnect()}
              >
                <Bluetooth size={16} />
                Connect trainer
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              aria-label={muted ? 'Unmute countdown cues' : 'Mute countdown cues'}
              title={muted ? 'Unmute countdown cues' : 'Mute countdown cues'}
              onClick={handleToggleMute}
            >
              {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </Button>
          </div>
        }
      />

      {!bluetoothSupported && (
        <div className="trainer-banner" data-tone="warning" role="status">
          <div className="trainer-banner-body">
            <p className="trainer-banner-title">
              <AlertTriangle size={15} />
              Web Bluetooth is unavailable in this browser
            </p>
            <p className="trainer-banner-text">
              Smart trainer control requires a Chromium browser (Chrome, Edge, Brave, or Opera) over
              HTTPS on macOS, Windows, Linux, ChromeOS, or Android. Safari, iOS/iPadOS browsers, and
              Firefox do not support Web Bluetooth. You can still preview workouts below
              {zwoEnabled ? ' or use Download ZWO in Calendar and Training plans.' : '.'}
            </p>
          </div>
        </div>
      )}

      {controlLost && (
        <div className="trainer-banner" data-tone="danger" role="alert">
          <div className="trainer-banner-body">
            <p className="trainer-banner-title">
              <AlertTriangle size={15} />
              Trainer control permission lost
            </p>
            <p className="trainer-banner-text">
              Another app or head unit took FTMS control of {device?.name ?? 'the trainer'}. Close
              competing BLE trainer apps or reclaim control here.
            </p>
          </div>
          <Button type="button" onClick={() => void handleReclaimControl()}>
            <BluetoothConnected size={16} />
            Reclaim control
          </Button>
        </div>
      )}

      {notice && (
        <div className="trainer-banner" data-tone={notice.tone} role="status">
          <div className="trainer-banner-body">
            <p className="trainer-banner-text">{notice.text}</p>
          </div>
          <div className="trainer-control-group">
            {isConnected && !controlLost && loadReleaseState === 'failed' && !activeCommand && (
              <Button type="button" size="sm" onClick={handleRetryDispatch}>
                Retry release
              </Button>
            )}
            {isConnected && !controlLost && targetWriteFailed && activeCommand && (
              <Button type="button" size="sm" onClick={handleRetryDispatch}>
                Retry target
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" onClick={() => setNotice(null)}>
              Dismiss
            </Button>
          </div>
        </div>
      )}

      <div className="trainer-toolbar">
        <div className="trainer-picker">
          <label htmlFor="trainer-workout-select">Session</label>
          <select
            id="trainer-workout-select"
            className="trainer-select"
            value={selectionId}
            onChange={(event) => handleSelectWorkout(event.target.value)}
          >
            <option value={QUICK_SELECTION}>Quick ERG / Slope (no workout)</option>
            {cyclingWorkouts.length > 0 && (
              <optgroup label="Saved cycling workouts">
                {cyclingWorkouts.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                    {item.date ? ` · ${item.date}` : item.planTitle ? ` · ${item.planTitle}` : ''}
                    {item.ready ? '' : ' (needs FTP or steps)'}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>
        <div className="trainer-toolbar-meta">
          <span>
            {ftp !== null ? (
              <>FTP {ftp} W</>
            ) : (
              <a
                className="text-button"
                href="/settings?tab=profile"
                onClick={openRoute('/settings?tab=profile')}
              >
                Set FTP in Settings
              </a>
            )}
          </span>
          {backToWorkoutHref && (
            <a
              className="text-button"
              href={backToWorkoutHref}
              onClick={openRoute(backToWorkoutHref)}
            >
              Open workout details
            </a>
          )}
        </div>
      </div>

      <p className="trainer-control-note">
        Control-only: Athlete Panel drives trainer resistance and does not record FIT files or
        auto-log completion. Record the ride on your Garmin (ANT+) or watch as usual.
      </p>

      {!planAnalysis.ok ? (
        <section className="trainer-issues" aria-label="Workout issues">
          <h2>Cannot load this workout on the trainer yet</h2>
          <ul>
            {planAnalysis.issues.map((issue) => (
              <li key={issue.path}>
                {issue.message}{' '}
                {issue.link && (
                  <a
                    className="text-button"
                    href={issue.link.href}
                    onClick={openRoute(issue.link.href)}
                  >
                    {issue.link.label}
                  </a>
                )}
              </li>
            ))}
          </ul>
          <div>
            <Button
              type="button"
              variant="outline"
              onClick={() => handleSelectWorkout(QUICK_SELECTION)}
            >
              Switch to Quick ERG / Slope
            </Button>
          </div>
        </section>
      ) : (
        <>
          {session.status === 'completed' && (
            <div className="trainer-banner" data-tone="warning" role="status">
              <div className="trainer-banner-body">
                <p className="trainer-banner-title">
                  Ride complete · {formatClock(session.totalElapsedMs / 1000)} elapsed
                </p>
                <p className="trainer-banner-text">
                  {!isConnected
                    ? 'Nothing was auto-logged by Athlete Panel.'
                    : controlLost
                      ? 'Trainer control was lost — reclaim control or Disconnect to release flywheel load. Nothing was auto-logged by Athlete Panel.'
                      : loadReleaseState === 'released'
                        ? 'Trainer resistance has been released to 0% grade. Nothing was auto-logged by Athlete Panel.'
                        : loadReleaseState === 'releasing'
                          ? 'Releasing trainer resistance… Nothing was auto-logged by Athlete Panel.'
                          : loadReleaseState === 'failed'
                            ? 'Trainer did not confirm load release — use Retry release or Disconnect before stepping off. Nothing was auto-logged by Athlete Panel.'
                            : 'Trainer load release has not been confirmed — Disconnect before stepping off if resistance is still held. Nothing was auto-logged by Athlete Panel.'}
                </p>
              </div>
              <div className="trainer-control-group">
                {backToWorkoutHref && (
                  <Button type="button" onClick={() => navigate(backToWorkoutHref)}>
                    Open workout to log completion
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSession((prev) => resetSession(prev))}
                >
                  <RotateCcw size={16} />
                  Ride again
                </Button>
              </div>
            </div>
          )}

          <ResistanceModeCard
            activeMode={activeMode}
            ergAvailable={ergAvailable}
            ergUnavailableReason={ergUnavailableReason}
            status={session.status}
            slopePercent={session.slopePercent}
            preferErgForBands={preferErgForBands}
            riderHint={riderHint}
            showExplainer={showExplainer}
            onSelectMode={(mode) => {
              if (mode === 'erg' && !powerControlSupported) return;
              setSession((prev) => selectResistanceMode(prev, mode));
            }}
            onToggleErgPref={handleToggleErgPref}
            onToggleExplainer={() => setShowExplainer((open) => !open)}
          />

          <section className="trainer-cockpit" aria-label="Live trainer cockpit">
            <div className="trainer-telemetry-grid">
              <div className="trainer-metric">
                <span className="trainer-metric-label">Power (3s)</span>
                <span className="trainer-metric-value" data-testid="trainer-power-value">
                  {telemetry.power3sWatts !== null ? (
                    <>
                      {telemetry.power3sWatts}
                      <span className="trainer-metric-unit">W</span>
                    </>
                  ) : (
                    '—'
                  )}
                </span>
                <span className="trainer-metric-sub">
                  {telemetry.powerWatts !== null
                    ? `Instant ${telemetry.powerWatts} W`
                    : connectionState === 'connected'
                      ? 'Start pedaling for live power'
                      : 'Connect trainer for live telemetry'}
                </span>
              </div>

              <div className="trainer-metric" data-mode={activeMode}>
                <span className="trainer-metric-label">
                  {activeMode === 'erg' ? 'ERG Target' : 'Road Slope'}
                </span>
                <span className="trainer-metric-value" data-testid="trainer-target-value">
                  {previewCommand ? (
                    previewCommand.mode === 'erg' ? (
                      <>
                        {previewCommand.watts}
                        <span className="trainer-metric-unit">W</span>
                      </>
                    ) : (
                      formatGrade(previewCommand.gradePercent)
                    )
                  ) : (
                    '—'
                  )}
                </span>
                <span className="trainer-metric-sub">
                  {session.status === 'paused'
                    ? !isConnected
                      ? 'Paused · timer stopped'
                      : controlLost
                        ? 'Paused · reclaim control to release load'
                        : loadReleaseState === 'released'
                          ? 'Paused · flywheel load released'
                          : loadReleaseState === 'releasing'
                            ? 'Paused · releasing flywheel load…'
                            : loadReleaseState === 'failed'
                              ? 'Paused · load release failed'
                              : 'Paused · load release unconfirmed'
                    : session.status === 'idle'
                      ? previewCommand?.mode === 'erg'
                        ? bandEffort
                          ? `Ready · Midpoint of ${bandEffort.label}`
                          : `Ready · ERG (${session.biasPercent}%)`
                        : `Ready · ${gradeFeelLabel(session.slopePercent)}`
                      : previewCommand?.mode === 'erg'
                        ? bandEffort
                          ? `Midpoint of ${bandEffort.label}`
                          : session.plan.kind === 'quick'
                            ? 'Quick ERG mode'
                            : `ERG · ${session.biasPercent}% bias`
                        : session.bailoutToSlope
                          ? 'Slope bailout · ERG paused'
                          : bandEffort
                            ? `Aim ${bandEffort.label}`
                            : gradeFeelLabel(session.slopePercent)}
                </span>
              </div>

              <div className="trainer-metric">
                <span className="trainer-metric-label">
                  {segment?.durationSeconds === null ? 'Elapsed' : 'Interval'}
                </span>
                <span className="trainer-metric-value" data-testid="trainer-timer-value">
                  {intervalDisplay.value}
                </span>
                <span className="trainer-metric-sub">{intervalDisplay.sub}</span>
              </div>

              <div className="trainer-metric">
                <span className="trainer-metric-label">Cadence</span>
                <span className="trainer-metric-value" data-testid="trainer-cadence-value">
                  {telemetry.cadenceRpm !== null ? (
                    <>
                      {Math.round(telemetry.cadenceRpm)}
                      <span className="trainer-metric-unit">rpm</span>
                    </>
                  ) : (
                    '—'
                  )}
                </span>
                <span className="trainer-metric-sub">
                  {telemetry.heartRateBpm !== null
                    ? `HR ${telemetry.heartRateBpm} bpm (trainer)`
                    : telemetry.speedKph !== null
                      ? `${telemetry.speedKph.toFixed(1)} km/h`
                      : 'Trainer power + cadence'}
                </span>
              </div>
            </div>

            <PowerTargetGauge
              status={session.status}
              connected={isConnected}
              controlLost={controlLost}
              loadReleaseState={loadReleaseState}
              command={previewCommand}
              segment={segment}
              biasPercent={session.biasPercent}
              livePower={telemetry.power3sWatts}
            />

            {segment && session.plan.kind === 'workout' && (
              <div className="trainer-cue-bar">
                <div className="trainer-cue-now">
                  <div className="trainer-cue-heading">
                    <span className="trainer-step-tag" data-mode={activeMode}>
                      {segment.stepLabel}
                    </span>
                    <span>{segment.effort.label}</span>
                  </div>
                  <p className="trainer-cue-text">{segment.cue}</p>
                </div>
                {upcoming && (
                  <div className="trainer-up-next">
                    Up next:{' '}
                    <strong>
                      {upcoming.stepLabel} · {upcoming.effort.label}
                    </strong>
                    {upcoming.durationSeconds !== null
                      ? ` (${formatClock(upcoming.durationSeconds)})`
                      : ' (Open lap)'}
                  </div>
                )}
              </div>
            )}

            <div className="trainer-controls">
              <div className="trainer-control-group">
                <Button type="button" className="trainer-primary-btn" onClick={handleTogglePlay}>
                  {session.status === 'running' ? (
                    <>
                      <Pause size={18} />
                      Pause
                    </>
                  ) : (
                    <>
                      <Play size={18} />
                      {session.status === 'paused'
                        ? 'Resume'
                        : session.status === 'completed'
                          ? 'Restart'
                          : 'Start ride'}
                    </>
                  )}
                </Button>

                {session.plan.kind === 'workout' && (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      className="trainer-touch-btn"
                      aria-label="Previous interval"
                      onClick={() => setSession((prev) => previousSegment(prev, Date.now()))}
                    >
                      <SkipBack size={18} />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="trainer-touch-btn"
                      aria-label={segment?.endsOnLapButton ? 'Next lap' : 'Next interval'}
                      onClick={() => setSession((prev) => nextSegment(prev, Date.now()))}
                    >
                      <SkipForward size={18} />
                      {segment?.endsOnLapButton ? 'Lap' : null}
                    </Button>
                  </>
                )}

                <Button
                  type="button"
                  variant="outline"
                  className="trainer-touch-btn"
                  aria-label="Reset ride"
                  onClick={() => setSession((prev) => resetSession(prev))}
                >
                  <RotateCcw size={16} />
                </Button>
              </div>

              <div className="trainer-control-group">
                {activeMode === 'erg' ? (
                  session.plan.kind === 'quick' ? (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        className="trainer-touch-btn"
                        onClick={() => setSession((prev) => adjustQuickWatts(prev, -10))}
                      >
                        −10 W
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        className="trainer-touch-btn"
                        onClick={() => setSession((prev) => adjustQuickWatts(prev, -5))}
                      >
                        −5 W
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        className="trainer-touch-btn"
                        onClick={() => setSession((prev) => adjustQuickWatts(prev, 5))}
                      >
                        +5 W
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        className="trainer-touch-btn"
                        onClick={() => setSession((prev) => adjustQuickWatts(prev, 10))}
                      >
                        +10 W
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        className="trainer-touch-btn"
                        aria-label="Decrease intensity 5%"
                        disabled={session.biasPercent <= MIN_BIAS_PERCENT}
                        onClick={() => setSession((prev) => adjustBias(prev, -5))}
                      >
                        −5%
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        className="trainer-bias-readout"
                        title="Reset intensity bias to 100%"
                        onClick={() => setSession((prev) => resetBias(prev))}
                      >
                        {session.biasPercent}%
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        className="trainer-touch-btn"
                        aria-label="Increase intensity 5%"
                        disabled={session.biasPercent >= MAX_BIAS_PERCENT}
                        onClick={() => setSession((prev) => adjustBias(prev, 5))}
                      >
                        +5%
                      </Button>
                    </>
                  )
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      className="trainer-touch-btn"
                      aria-label="Decrease slope 1%"
                      onClick={() => setSession((prev) => adjustSlope(prev, -1))}
                    >
                      −1%
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="trainer-touch-btn"
                      aria-label="Decrease slope 0.5%"
                      onClick={() => setSession((prev) => adjustSlope(prev, -0.5))}
                    >
                      −0.5%
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="trainer-touch-btn"
                      aria-label="Increase slope 0.5%"
                      onClick={() => setSession((prev) => adjustSlope(prev, 0.5))}
                    >
                      +0.5%
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="trainer-touch-btn"
                      aria-label="Increase slope 1%"
                      onClick={() => setSession((prev) => adjustSlope(prev, 1))}
                    >
                      +1%
                    </Button>
                  </>
                )}
              </div>
            </div>

            {activeMode === 'slope' && (
              <div className="trainer-presets-row" role="group" aria-label="Virtual grade presets">
                <span className="trainer-presets-label">
                  Virtual resistance presets (Zwift Cog friendly):
                </span>
                {SLOPE_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className="trainer-preset-btn"
                    data-active={Math.abs(session.slopePercent - preset.grade) < 0.05}
                    onClick={() => setSession((prev) => setSlope(prev, preset.grade))}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            )}

            <p className="trainer-shortcuts-hint">
              Shortcuts: Space play/pause · E ERG/Slope · −/+ adjust · 0 reset bias · [ / ]
              prev/next interval
            </p>
          </section>

          {session.plan.kind === 'workout' && (
            <section className="trainer-profile-card" aria-label="Workout profile and intervals">
              <div className="trainer-profile-header">
                <h2>{session.plan.title}</h2>
                <span className="trainer-control-note">
                  {session.plan.timedTotalSeconds > 0
                    ? `${formatClock(session.plan.timedTotalSeconds)} timed`
                    : 'Open intervals'}
                  {' · '}
                  {session.plan.segments.length}{' '}
                  {session.plan.segments.length === 1 ? 'segment' : 'segments'}
                  {' · '}
                  orange line inside band = ERG midpoint lock
                </span>
              </div>

              <WorkoutProfileChart
                plan={session.plan}
                session={session}
                onSelectSegment={(index) =>
                  setSession((prev) => jumpToSegment(prev, index, Date.now()))
                }
              />

              <ol className="trainer-segment-list" aria-label="Workout segments">
                {session.plan.segments.map((seg, index) => {
                  const active = index === session.segmentIndex;
                  return (
                    <li key={seg.id}>
                      <button
                        type="button"
                        className="trainer-segment-row"
                        data-active={active}
                        aria-current={active ? 'step' : undefined}
                        onClick={() => setSession((prev) => jumpToSegment(prev, index, Date.now()))}
                      >
                        <span className="trainer-segment-time">
                          {seg.durationSeconds !== null
                            ? `${formatClock(seg.startSeconds)}–${formatClock(seg.startSeconds + seg.durationSeconds)}`
                            : 'Lap step'}
                        </span>
                        <span className="trainer-segment-main">
                          <strong>
                            {seg.stepLabel} · {seg.effort.label}
                          </strong>
                          {seg.notes && <div className="trainer-segment-cue">{seg.notes}</div>}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function TrainerLaunchAction({
  data,
  selection,
}: PluginPageProps & { selection?: ExtensionSelection }) {
  const { navigate } = useWorkspace();
  const workout =
    selection?.kind === 'workout' ? data.workouts.find((w) => w.id === selection.id) : undefined;
  if (!workout || !isCyclingWorkout(workout)) return null;
  return (
    <Button
      type="button"
      variant="outline"
      className="button"
      onClick={() => navigate(`/trainer?workout=${encodeURIComponent(workout.id)}`)}
    >
      <Bike size={15} />
      Ride on trainer
    </Button>
  );
}

function TrainerPluginGuide() {
  const { data, navigate } = useWorkspace();
  const today = localDate(new Date(), data.profile?.timezone);
  const nextRide = useMemo(() => listCyclingWorkouts(data, today)[0] ?? null, [data, today]);
  const open = (href: string) => (event: ReactMouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    navigate(href);
  };
  return (
    <div className="trainer-plugin-guide">
      <p>
        Control a Bluetooth FTMS smart trainer (such as Wahoo KICKR CORE) in{' '}
        <strong>Chrome, Edge, Brave, or Opera</strong> on macOS, Windows, Linux, ChromeOS, or
        Android. Control-only — keep recording on your Garmin (ANT+) or watch.
      </p>
      <div className="trainer-plugin-links">
        <a className="text-button" href="/trainer" onClick={open('/trainer')}>
          Open Smart trainer
        </a>
        {nextRide && (
          <a className="text-button" href={nextRide.href} onClick={open(nextRide.href)}>
            Ride “{nextRide.title}”
          </a>
        )}
      </div>
    </div>
  );
}

export const contributions = {
  'trainer-launch': TrainerLaunchAction,
  'trainer-guide': TrainerPluginGuide,
};
