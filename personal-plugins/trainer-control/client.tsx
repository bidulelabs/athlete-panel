'use client';
import {
  useState,
  useRef,
  useMemo,
  useEffect,
  useCallback,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  AlertTriangle,
  Bike,
  HeartPulse,
  Bluetooth,
  BluetoothConnected,
  BluetoothOff,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  ChevronDown,
} from 'lucide-react';
import {
  Button,
  localDate,
  useWorkspace,
  type ExtensionSelection,
  type PluginPageProps,
} from '@athlete-panel/ui';
import { powerBounds } from '../../plugins/training/public/shared';
import { useHeartRate, useRideRecording, type FreshCadence } from './recording';
import { TrainerCueAudio } from './audio';
import { type LoadReleaseState } from './cockpit-parts';
import { RideCockpit } from './ride-cockpit';
import { usePreferences } from './preferences';
import { feedback, supportsMode, settings } from './intervals';
import {
  RollingPowerWindow,
  createSessionState,
  finishSession,
  isSessionActive,
  pauseSession,
  resetSession,
  resolveActiveCommand,
  selectResistanceMode,
  setBandUseErg,
  setQuickMode,
  startSession,
  tickFromTelemetry,
  tickSession,
  type TrainerSessionState,
  type RideCommand,
} from './engine';
import {
  buildTrainerPlan,
  createQuickErgPlan,
  isCyclingWorkout,
  listCyclingWorkouts,
  normalizeFtp,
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
  if (valid === null) return 150;
  return Math.max(60, Math.round((valid * 0.65) / 5) * 5);
}

export default function TrainerPage({ data }: PluginPageProps) {
  const { envelope, navigate, publicDemo } = useWorkspace();
  const profileFtp = normalizeFtp(data.profile?.ftpWatts);
  const today = localDate(new Date(), data.profile?.timezone);
  const cyclingWorkouts = useMemo(() => listCyclingWorkouts(data, today), [data, today]);
  const zwoEnabled = envelope.plugins.some(
    (plugin) => plugin.id === 'cycling-zwo-export' && plugin.enabled,
  );

  const [bluetoothSupported, setBluetoothSupported] = useState(true);
  const [preferErgForBands, setPreferErgForBands] = useState(true);
  const { prefs, update } = usePreferences();
  const [fullscreen, setFullscreen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const change = () => setFullscreen(document.fullscreenElement === root.current);
    document.addEventListener('fullscreenchange', change);
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (fullscreen) setFullscreen(false);
    else if (root.current?.requestFullscreen)
      void root.current.requestFullscreen().catch(() => setFullscreen(true));
    else setFullscreen(true);
  };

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

  const currentWorkout = useMemo(
    () =>
      selectionId === QUICK_SELECTION
        ? undefined
        : data.workouts.find((workout) => workout.id === selectionId && isCyclingWorkout(workout)),
    [data.workouts, selectionId],
  );

  const analysis = useMemo(() => {
    if (selectionId === QUICK_SELECTION) {
      return {
        ok: true as const,
        plan: createQuickErgPlan(defaultQuickWattsForFtp(profileFtp), 'erg'),
      };
    }
    if (!currentWorkout) {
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
    return buildTrainerPlan(currentWorkout, profileFtp);
  }, [profileFtp, currentWorkout, selectionId]);

  // Keep the prescription, FTP and revision together from selection through the summary.
  // A refresh can remove the workout even while waiting for the first pedal stroke.
  const [loaded, setLoaded] = useState({
    selectionId,
    workout: currentWorkout,
    ftp: profileFtp,
    analysis,
  });
  const { workout: selectedWorkout, ftp, analysis: planAnalysis } = loaded;
  const activePlan = planAnalysis.ok ? planAnalysis.plan : null;

  const [session, setSession] = useState<TrainerSessionState>(() =>
    createSessionState(activePlan ?? createQuickErgPlan(defaultQuickWattsForFtp(ftp), 'erg'), {
      quickWatts: defaultQuickWattsForFtp(ftp),
      bandUseErg: true,
    }),
  );

  const heart = useHeartRate();
  const { setRelay } = heart;
  const [freshPower, setFreshPower] = useState<{ watts: number; at: number } | null>(null);
  const [cadence, setCadence] = useState<FreshCadence | null>(null);
  // A silent meter can remain connected while the ride is paused or waiting to start.
  useEffect(() => {
    if (!freshPower) return;
    const timeout = setTimeout(() => setFreshPower(null), 5000);
    return () => clearTimeout(timeout);
  }, [freshPower]);
  useEffect(() => {
    if (!cadence) return;
    const timeout = setTimeout(() => setCadence(null), 5000);
    return () => clearTimeout(timeout);
  }, [cadence]);
  const recorded = useRideRecording(session, selectedWorkout, heart.reading, freshPower, cadence);
  useEffect(() => {
    setSession((s) => ({
      ...s,
      biasPercent: s.plan.kind === 'quick' ? 100 : prefs.bias,
      autoExtend: prefs.auto,
    }));
  }, [prefs.auto, prefs.bias, session.original]);
  const zones = useMemo(
    () => powerBounds(ftp, data.profile?.powerZonePercentFtp),
    [ftp, data.profile?.powerZonePercentFtp],
  );
  useEffect(() => {
    if (loaded.selectionId === selectionId) {
      if (session.status !== 'idle') return;
      if (loaded.ftp === profileFtp && loaded.workout?.revision === currentWorkout?.revision)
        return;
    }
    setLoaded({ selectionId, workout: currentWorkout, ftp: profileFtp, analysis });
    if (!analysis.ok) {
      setSession(resetSession);
      return;
    }
    setSession(
      createSessionState(analysis.plan, {
        quickWatts: defaultQuickWattsForFtp(profileFtp),
        bandUseErg: preferErgForBands,
      }),
    );
  }, [
    analysis,
    currentWorkout,
    loaded,
    preferErgForBands,
    profileFtp,
    selectionId,
    session.status,
  ]);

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
  const muted = prefs.muted;
  const handleToggleMute = () => {
    getAudio().unlock();
    update({ muted: !muted });
  };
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
          : command.mode === 'resistance'
            ? transport.setResistancePercent(command.percent)
            : transport.setSimulationGrade(command.gradePercent);
      void promise
        .then(() => {
          if (dispatchGenRef.current !== gen) return;
          setTargetWriteFailed(false);
        })
        .catch((err: unknown) => {
          if (dispatchGenRef.current !== gen) return;
          // Keep the failed signature until a different command or an explicit retry.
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
        setRelay(null);
        setFreshPower(null);
        setCadence(null);
        powerSmootherRef.current.clear();
        setTelemetry((prev) => ({
          ...prev,
          powerWatts: null,
          power3sWatts: null,
          cadenceRpm: null,
          speedKph: null,
          heartRateBpm: null,
        }));
        setSession((prev) => pauseSession(prev, Date.now()));
        if (!event.intentional) {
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
        const now = event.data.timestampMs;
        if (event.cadenceSampleRpm != null) setCadence({ rpm: event.cadenceSampleRpm, at: now });
        if (event.powerSampleWatts !== null)
          setFreshPower({ watts: event.powerSampleWatts, at: now });
        if (event.heartSampleBpm != null) setRelay({ bpm: event.heartSampleBpm, at: now });
        const nextPower3s =
          event.powerSampleWatts !== null
            ? powerSmootherRef.current.push(event.powerSampleWatts, now)
            : powerSmootherRef.current.average(now);
        setTelemetry({ ...event.data, power3sWatts: nextPower3s });
        setSession((prev) => {
          const { state: next, cues } = tickFromTelemetry(prev, now, event.powerSampleWatts);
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
  }, [getAudio, getTransport, setRelay]);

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

  const segment = session.plan.segments[session.segmentIndex];
  const mode = segment ? settings(session, segment).mode : 'erg';
  const incompatible = !supportsMode(
    device,
    mode === 'erg' && !powerControlSupported ? 'slope' : mode,
  );
  const activeCommand: RideCommand | null = incompatible ? null : resolvedCommand;
  const commandSignature = JSON.stringify(activeCommand);
  useEffect(() => {
    if (incompatible && isSessionActive(session)) {
      setSession((s) => pauseSession(s, Date.now()));
      setNotice({
        tone: 'warning',
        text: 'Mode unavailable on this trainer. Choose another mode before resuming.',
      });
    }
  }, [incompatible, session.status]);
  useEffect(() => {
    getAudio().muted = muted;
  }, [muted, getAudio]);
  useEffect(() => {
    powerSmootherRef.current = new RollingPowerWindow(prefs.smooth * 1000);
  }, [prefs.smooth]);
  const beat = heart.reading?.bpm ?? null;
  const second = Math.floor(session.totalElapsedMs / 1000);
  useEffect(() => {
    if (mode !== 'hr') return;
    const now = Date.now();
    setSession((s) =>
      feedback(
        s,
        now,
        controlLost || connectionState !== 'connected' || targetWriteFailed ? null : beat,
        device?.powerRange.maxWatts,
        device?.powerRange.minWatts,
      ),
    );
  }, [second, mode, beat, controlLost, connectionState, device, targetWriteFailed]);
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

  // Keep the screen awake from Start ride, including while waiting for the first watts.
  const sessionActive = isSessionActive(session);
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

    if (sessionActive) {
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
  }, [sessionActive]);

  // Guard against accidental tab close while riding.
  useEffect(() => {
    const activeRide = sessionActive || (session.totalElapsedMs > 0 && session.status === 'paused');
    if (!activeRide) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [sessionActive, session.status, session.totalElapsedMs]);

  const handleSelectWorkout = useCallback((nextId: string) => {
    // Close the current ride on its own clock before loading a new prescription.
    setSession((previous) => finishSession(previous, Date.now()));
    setSelectionId(nextId);
    const nextUrl =
      nextId === QUICK_SELECTION ? '/trainer' : `/trainer?workout=${encodeURIComponent(nextId)}`;
    window.history.replaceState(null, '', nextUrl);
  }, []);

  const handleToggleErgPref = () => {
    const next = !preferErgForBands;
    try {
      window.localStorage.setItem(ERG_FIRST_STORAGE_KEY, String(next));
    } catch {
      // Storage may be unavailable in private windows.
    }
    setSession((current) => setBandUseErg(current, next));
    setPreferErgForBands(next);
  };

  const handleConnect = useCallback(async () => {
    setNotice(null);
    setConnectionState('connecting');
    try {
      const info = await getTransport().connect(heart.sensor.deviceId);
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
  }, [getTransport, heart.sensor]);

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
      isSessionActive(prev)
        ? pauseSession(prev, now)
        : startSession(prev, now, connectionState === 'connected' ? 'onPower' : 'immediate'),
    );
  }, [connectionState, getAudio]);

  const openRoute = (href: string) => (event: ReactMouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    navigate(href);
  };

  const sensorActive = heart.status !== 'off' && heart.status !== 'failed';
  const isConnected = connectionState === 'connected';
  const backToWorkoutHref = currentWorkout ? workoutCalendarHref(currentWorkout, data) : null;
  const handleRetryDispatch = useCallback(() => {
    setNotice(null);
    setTargetWriteFailed(false);
    lastDispatchedSignatureRef.current = null;
    setDispatchNonce((n) => n + 1);
  }, []);

  const trainerName = device?.name ?? 'FTMS Trainer';
  const trainerStatus = isConnected
    ? `Connected · ${trainerName}`
    : connectionState === 'connecting'
      ? 'Connecting…'
      : connectionState === 'reconnecting'
        ? `Reconnecting (${reconnectInfo?.attempt ?? 1}/${reconnectInfo?.maxAttempts ?? 4})…`
        : 'Not connected';
  const disconnectLabel = isConnected ? `Disconnect · ${trainerName}` : `Cancel · ${trainerStatus}`;
  const pairing = (
    <>
      <span className="sr-only" role="status">
        {trainerStatus}
      </span>
      {isConnected || connectionState === 'reconnecting' ? (
        <Button
          type="button"
          variant="outline"
          data-paired={isConnected}
          aria-label={isConnected ? 'Disconnect' : 'Cancel trainer reconnect'}
          title={disconnectLabel}
          onClick={() => void handleDisconnect()}
        >
          {isConnected ? <BluetoothConnected size={16} /> : <BluetoothOff size={16} />}
          <span className="trainer-device-label">{disconnectLabel}</span>
        </Button>
      ) : (
        <Button
          type="button"
          aria-label="Connect trainer"
          title="Connect trainer"
          disabled={
            !bluetoothSupported || connectionState === 'connecting' || heart.status === 'connecting'
          }
          onClick={() => void handleConnect()}
        >
          <Bluetooth size={16} />
          <span>{connectionState === 'connecting' ? trainerStatus : 'Connect trainer'}</span>
        </Button>
      )}
      <Button
        type="button"
        variant="outline"
        disabled={!bluetoothSupported || connectionState === 'connecting'}
        aria-label={
          heart.status === 'reconnecting'
            ? 'Cancel HR reconnect'
            : heart.status === 'connecting'
              ? 'Cancel HR pairing'
              : sensorActive
                ? 'Disconnect HR'
                : 'Connect HR'
        }
        data-paired={sensorActive}
        title={heart.name || 'Pair a Bluetooth heart rate strap or watch'}
        onClick={() =>
          sensorActive ? heart.sensor.disconnect() : void heart.sensor.connect(device?.id)
        }
      >
        <HeartPulse size={16} />
        <span>
          {heart.status === 'reconnecting'
            ? 'Cancel HR reconnect'
            : heart.status === 'connecting'
              ? 'Cancel HR pairing'
              : sensorActive
                ? 'Disconnect HR'
                : 'Connect HR'}
        </span>
      </Button>
    </>
  );
  return (
    <div ref={root} className="trainer-page" data-full={fullscreen}>
      <header className="hb-head">
        <h1 aria-label="Smart trainer">Smart trainer</h1>
        <div className="hb-picker">
          <h2>{session.plan.title}</h2>
          <ChevronDown size={16} />
          <select
            aria-label="Session"
            id="trainer-workout-select"
            className="trainer-select"
            value={selectionId}
            onChange={(event) => handleSelectWorkout(event.target.value)}
          >
            <option value={QUICK_SELECTION}>Quick ERG / Slope (no workout)</option>
            {selectionId !== QUICK_SELECTION && !currentWorkout && (
              <option value={selectionId} disabled>
                {selectedWorkout?.title ?? 'Unavailable workout'}
              </option>
            )}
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
        <div className="trainer-header-actions">
          {pairing}
          <Button
            type="button"
            variant="outline"
            aria-label={muted ? 'Unmute countdown cues' : 'Mute countdown cues'}
            title={muted ? 'Unmute countdown cues' : 'Mute countdown cues'}
            onClick={handleToggleMute}
          >
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </Button>

          <button
            className="hb-icon"
            aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}
            onClick={toggleFull}
          >
            {fullscreen ? <Minimize /> : <Maximize />}
          </button>
        </div>
      </header>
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

      {heart.status === 'failed' && (
        <p className="trainer-control-note" role="status">
          Heart rate sensor unavailable. Turn on Bluetooth heart rate broadcasting and try Connect
          HR again.
        </p>
      )}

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
        <RideCockpit
          key={selectionId}
          pairing={pairing}
          s={session}
          set={setSession}
          prefs={prefs}
          update={update}
          ftp={ftp}
          zones={zones}
          heartZones={data.profile?.heartRateZones.cycling ?? []}
          heart={heart.reading}
          heartName={heart.name}
          cadence={cadence}
          freshPower={freshPower}
          smoothed={telemetry.power3sWatts}
          speed={telemetry.speedKph}
          device={device}
          connected={isConnected}
          blocked={
            connectionState === 'reconnecting' || connectionState === 'connecting' || incompatible
          }
          lost={controlLost}
          release={loadReleaseState}
          failed={targetWriteFailed}
          togglePlay={handleTogglePlay}
          toggleFull={toggleFull}
          toggleMute={handleToggleMute}
          preferErg={preferErgForBands}
          toggleErg={handleToggleErgPref}
          trace={recorded.trace}
          saved={recorded.saved}
          message={recorded.message}
          details={backToWorkoutHref}
          demo={publicDemo}
        />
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
        Android. Pair an optional Bluetooth heart rate sensor with Connect HR. Finished rides save
        automatically. Use Finish ride to log an early stop. You can review matching watch imports
        in Activities.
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
