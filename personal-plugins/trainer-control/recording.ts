import { useEffect, useRef, useState } from 'react';
import {
  maxPowerWatts,
  maxTrainerSamples,
  type TrainerRide,
  type Workout,
} from '@athlete-panel/contracts';
import { localDate, requestId, useWorkspace } from '@athlete-panel/ui';
import {
  submitTrainerRide,
  onTrainerRideSaved,
} from '../../plugins/activity-records/public/client';
import type { TrainerSessionState } from './engine';
import { currentHeart, HeartSensor, type HeartReading, type HeartStatus } from './heart-rate';

export function useHeartRate() {
  const [status, setStatus] = useState<HeartStatus>('off');
  const [name, setName] = useState('');
  const [direct, setDirect] = useState<HeartReading | null>(null);
  const [relay, setRelay] = useState<HeartReading | null>(null);
  const [sensor] = useState(
    () =>
      new HeartSensor((s, label) => {
        setStatus(s);
        setName(label ?? '');
      }, setDirect),
  );
  useEffect(() => {
    const stop = () => sensor.disconnect();
    window.addEventListener('pagehide', stop);
    return () => {
      window.removeEventListener('pagehide', stop);
      stop();
    };
  }, [sensor]);
  useEffect(() => {
    if (!direct) return;
    const timer = setTimeout(() => setDirect(null), 5000);
    return () => clearTimeout(timer);
  }, [direct]);
  useEffect(() => {
    if (!relay) return;
    const timer = setTimeout(() => setRelay(null), 5000);
    return () => clearTimeout(timer);
  }, [relay]);
  return { sensor, status, name, setRelay, reading: currentHeart(direct, relay, Date.now()) };
}

export type TracePoint = {
  second: number;
  index: number;
  offset: number;
  power: number | null;
  cadence: number | null;
  heart: number | null;
};
export type FreshCadence = { rpm: number; at: number };
export class RideSamples {
  trace: TracePoint[] = [];
  private traceStride = 1;
  private cadenceAt = -1;
  private powerSum = 0;
  private powerCount = 0;
  private samples: TrainerRide['heartSamples'] = [];
  private stride = 1;
  // The watts the trainer reported, second by second, kept for the power curve the way the
  // heart readings are kept for cardio. Thinned on the same rule so a long ride stays inside
  // the JSON transport, which also keeps the gap between samples a whole number of seconds.
  private powerReadings: TrainerRide['powerSamples'] = [];
  private powerStride = 1;
  private lastPowerAt = -1;
  private lastHeartAt = -1;
  private lastSource?: HeartReading['source'];
  constructor(
    readonly startedAt: number,
    readonly workout: TrainerRide['workout'],
  ) {}
  observe(
    session: TrainerSessionState,
    since: number,
    heart: HeartReading | null,
    power: { watts: number; at: number } | null,
    cadence: FreshCadence | null,
  ) {
    const second = Math.floor(session.totalElapsedMs / 1000);
    const latest = this.trace.at(-1);
    const point: TracePoint =
      latest?.second === second
        ? latest
        : {
            second,
            index: session.segmentIndex,
            offset: session.segmentElapsedMs / 1000,
            power: null,
            heart: null,
            cadence: null,
          };
    if (power && power.at >= since && power.at > this.lastPowerAt && power.watts >= 0)
      point.power = power.watts;
    if (
      heart &&
      heart.at >= since &&
      (heart.at > this.lastHeartAt || heart.source !== this.lastSource)
    )
      point.heart = heart.bpm;
    if (cadence && cadence.at >= since && cadence.at > this.cadenceAt) {
      point.cadence = cadence.rpm;
      this.cadenceAt = cadence.at;
    }
    if (latest !== point && (!latest || second - latest.second >= this.traceStride)) {
      if (this.trace.length >= maxTrainerSamples) {
        this.trace = this.trace.filter((_, i) => i % 2 === 0);
        this.traceStride *= 2;
      }
      this.trace.push(point);
    }
    this.record(session.totalElapsedMs, since, heart, power);
  }
  record(
    elapsedMs: number,
    since: number,
    heart: HeartReading | null,
    power: { watts: number; at: number } | null,
  ) {
    if (power && power.at >= since && power.at > this.lastPowerAt && power.watts >= 0) {
      this.lastPowerAt = power.at;
      const watts = Math.round(power.watts);
      // A reading the power store will not take is left out of the series, which leaves a gap
      // where it would have sat, and out of the average with it. FTMS reports a signed 16-bit
      // value, so a sensor spike can run far past `maxPowerWatts`, and one of those would
      // otherwise make the whole ride unsubmittable — losing its heart series and its summary
      // with it, and losing them for good, since the offline queue retries the same payload.
      // Dropped rather than clamped: clamping would record 2500 W as something the rider
      // actually held. The average leaves it out for the same reason, and because a pacing
      // plan rides a past course at `averagePowerWatts`: one spike in the sum would hand the
      // plan an hour the rider never rode.
      if (watts <= maxPowerWatts) {
        this.powerSum += power.watts;
        this.powerCount++;
        const second = Math.floor(elapsedMs / 1000);
        const last = this.powerReadings.at(-1);
        if (!last || second - last[0] >= this.powerStride) {
          if (this.powerReadings.length === maxTrainerSamples) {
            this.powerReadings = this.powerReadings.filter((_, i) => i % 2 === 0);
            this.powerStride *= 2;
          }
          this.powerReadings.push([second, watts]);
        }
      }
    }
    if (!heart || heart.at < since || heart.at < this.lastHeartAt) return;
    const directUpgrade = heart.source === 'sensor' && this.lastSource === 'trainer';
    if (heart.at === this.lastHeartAt && !directUpgrade) return;
    this.lastHeartAt = heart.at;
    const second = Math.floor(elapsedMs / 1000);
    const last = this.samples.at(-1);
    // A direct notification can follow a relayed value in the same time slot.
    if (last && last[0] === second && directUpgrade) {
      last[1] = heart.bpm;
      this.lastSource = heart.source;
      return;
    }
    if (last && second - last[0] < this.stride) return;
    // Bound even long rides below the normal JSON transport limit.
    if (this.samples.length === maxTrainerSamples) {
      this.samples = this.samples.filter((_, i) => i % 2 === 0);
      this.stride *= 2;
    }
    this.lastSource = heart.source;
    this.samples.push([second, heart.bpm]);
  }
  finish(session: TrainerSessionState): TrainerRide {
    const durationSeconds = Math.ceil(session.totalElapsedMs / 1000);
    return {
      idempotencyKey: requestId(),
      title: session.plan.title.slice(0, 512),
      workout: this.workout,
      startedAt: new Date(this.startedAt).toISOString(),
      partial: Boolean(session.endedEarly),
      durationSeconds,
      averagePowerWatts: this.powerCount ? Math.round(this.powerSum / this.powerCount) : null,
      heartSamples: this.samples.filter(([sec]) => sec < durationSeconds),
      powerSamples: this.powerReadings.filter(([sec]) => sec < durationSeconds),
    };
  }
}

export function useRideRecording(
  session: TrainerSessionState,
  workout: Workout | undefined,
  heart: HeartReading | null,
  power: { watts: number; at: number } | null,
  cadence: FreshCadence | null,
) {
  const { request, publicDemo, data } = useWorkspace();
  const [saved, setSaved] = useState<{ id: string; date: string } | null>(null);
  const timezone = data.profile?.timezone;
  const ride = useRef<RideSamples | null>(null);
  const since = useRef<number | null>(null);
  const [trace, setTrace] = useState<TracePoint[]>([]);
  const [message, setMessage] = useState('');
  const pending = useRef<string | null>(null);
  useEffect(
    () =>
      onTrainerRideSaved((key, text, id, startedAt) => {
        if (key === pending.current) {
          pending.current = null;
          setMessage(text);
          setSaved({ id, date: localDate(new Date(startedAt), timezone) });
        }
      }),
    [timezone],
  );
  useEffect(() => {
    // Waiting for watts after Resume still belongs to the same recording.
    if (session.status === 'idle') {
      ride.current = null;
      setSaved(null);
      setTrace((prev) => (prev.length ? [] : prev));
      pending.current = null;
      setMessage('');
    }
    if (session.status === 'running') {
      since.current ??= session.lastTickMs ?? Date.now();
      if (!ride.current) {
        ride.current = new RideSamples(
          since.current - session.totalElapsedMs,
          workout ? { id: workout.id, expectedRevision: workout.revision } : null,
        );
        pending.current = null;
        setMessage('');
      }
      ride.current.observe(session, since.current, heart, power, cadence);
      setTrace(ride.current.trace);
    } else since.current = null;
    if (session.status !== 'completed' || !ride.current || session.totalElapsedMs <= 0) return;
    if (publicDemo) return;
    const result = ride.current.finish(session);
    ride.current = null;
    pending.current = result.idempotencyKey;
    setMessage('Saving ride…');
    void submitTrainerRide(request, result).then((text) => {
      if (pending.current === result.idempotencyKey) setMessage(text);
    });
  }, [session, workout, heart, power, cadence, request, publicDemo]);
  return { trace, saved, message: publicDemo ? 'Demo rides are not saved.' : message };
}
