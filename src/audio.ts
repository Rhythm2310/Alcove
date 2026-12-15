import type { AmbientKind } from "./db";

const activeChimes = new Set<{ ctx: AudioContext; timer: ReturnType<typeof setTimeout> }>();

export function playChime(volume = 0.65): void {
  const safeVol = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0.65;
  if (safeVol <= 0) return;
  try {
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    // Cap overlapping chime contexts so rapid triggers never leak audio hardware handles
    if (activeChimes.size >= 3) {
      const oldest = activeChimes.values().next().value;
      if (oldest) {
        clearTimeout(oldest.timer);
        void oldest.ctx.close().catch(() => {});
        activeChimes.delete(oldest);
      }
    }

    const ctx = new AudioCtx();
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const peak = Math.min(0.25, Math.max(0.01, safeVol * 0.18));
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const start = now + i * 0.11;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peak, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.65);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.7);
    });

    const entry = {
      ctx,
      timer: setTimeout(() => {
        activeChimes.delete(entry);
        void ctx.close().catch(() => {});
      }, 1200),
    };
    activeChimes.add(entry);
  } catch {
    // Ignore when Web Audio is unavailable
  }
}

export function disposeChimes(): void {
  for (const entry of activeChimes) {
    clearTimeout(entry.timer);
    void entry.ctx.close().catch(() => {});
  }
  activeChimes.clear();
}

export class AmbientEngine {
  #ctx: AudioContext | null = null;
  #gain: GainNode | null = null;
  #filter: BiquadFilterNode | null = null;
  #source: AudioBufferSourceNode | null = null;
  #kind: AmbientKind = "off";
  #lastVol = -1;

  resume(): void {
    if (this.#ctx && this.#ctx.state === "suspended") {
      void this.#ctx.resume().catch(() => {});
    }
  }

  set(kind: AmbientKind, volume: number): void {
    const safeVol = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0.35;
    if (kind === "off" || safeVol <= 0) {
      this.stop();
      return;
    }

    if (this.#kind === kind && this.#ctx && this.#gain) {
      this.resume();
      if (Math.abs(this.#lastVol - safeVol) > 0.001) {
        this.#gain.gain.setTargetAtTime(safeVol * 0.28, this.#ctx.currentTime, 0.08);
        this.#lastVol = safeVol;
      }
      return;
    }

    this.stop();

    try {
      const AudioCtx =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      if (ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
      const seconds = 3;
      const length = ctx.sampleRate * seconds;
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);

      let lastOut = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.03 * white) / 1.03;
        data[i] = lastOut * 3.2;
      }

      const fade = Math.min(2048, Math.floor(length / 10));
      for (let i = 0; i < fade; i++) {
        const t = i / fade;
        data[i] = data[i]! * t + data[length - fade + i]! * (1 - t);
      }

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = kind === "brown" ? "lowpass" : "bandpass";
      filter.frequency.value = kind === "brown" ? 280 : 950;
      filter.Q.value = kind === "brown" ? 0.7 : 0.45;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.setTargetAtTime(safeVol * 0.28, ctx.currentTime, 0.15);

      source.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      source.start();

      this.#ctx = ctx;
      this.#source = source;
      this.#filter = filter;
      this.#gain = gain;
      this.#kind = kind;
      this.#lastVol = safeVol;
    } catch {
      this.stop();
    }
  }

  stop(): void {
    try {
      this.#source?.stop();
    } catch {
      // Ignore already stopped
    }
    this.#source?.disconnect();
    this.#filter?.disconnect();
    this.#gain?.disconnect();
    if (this.#ctx) {
      void this.#ctx.close().catch(() => {});
    }
    this.#source = null;
    this.#filter = null;
    this.#gain = null;
    this.#ctx = null;
    this.#kind = "off";
    this.#lastVol = -1;
  }
}
