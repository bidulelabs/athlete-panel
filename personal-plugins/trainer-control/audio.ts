import type { AudioCue } from './engine';

/** Minimal Web Audio API cue synthesizer (zero external audio files). */
export class TrainerCueAudio {
  private context: AudioContext | null = null;
  muted = false;

  unlock(): void {
    if (typeof window === 'undefined') return;
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    if (!this.context) {
      try {
        this.context = new Ctor();
      } catch {
        return;
      }
    }
    if (this.context.state === 'suspended') {
      void this.context.resume().catch(() => {});
    }
  }

  play(cue: AudioCue): void {
    if (this.muted) return;
    if (!this.context) this.unlock();
    const ctx = this.context;
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const frequency = cue === 'complete' ? 1046 : cue === 'change' ? 880 : 660;
    const duration = cue === 'complete' ? 0.28 : cue === 'change' ? 0.16 : 0.09;

    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(frequency, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.14, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    } catch {
      // Ignore audio scheduling failures when browser blocks playback.
    }
  }

  dispose(): void {
    if (this.context) {
      void this.context.close().catch(() => {});
      this.context = null;
    }
  }
}
