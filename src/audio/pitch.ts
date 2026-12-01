import { PitchDetector } from 'pitchy';
import type { PitchFrame } from '../model';

export const MIN_CLARITY = 0.82;
export const MIN_RMS = 0.004;
const MIN_HZ = 63;
const MAX_HZ = 1500;

export function hzToCents(hz: number, tonicHz: number): number {
  return 1200 * Math.log2(hz / tonicHz);
}

export function centsToHz(cents: number, tonicHz: number): number {
  return tonicHz * 2 ** (cents / 1200);
}

export function usablePitch(frame: PitchFrame): frame is PitchFrame & { hz: number } {
  return frame.hz !== null && frame.hz > 0 && Number.isFinite(frame.hz)
    && frame.clarity >= MIN_CLARITY && frame.rms >= MIN_RMS;
}

export class PitchEstimator {
  private readonly detector: PitchDetector<Float32Array>;

  constructor(private readonly inputLength: number, private readonly sampleRate: number) {
    this.detector = PitchDetector.forFloat32Array(inputLength);
  }

  measure(samples: Float32Array, time: number): PitchFrame {
    let squareSum = 0;
    for (let i = 0; i < this.inputLength; i += 1) squareSum += samples[i] ** 2;
    const rms = Math.sqrt(squareSum / this.inputLength);
    if (rms < MIN_RMS) return { time, hz: null, clarity: 0, rms };

    const [frequency, clarity] = this.detector.findPitch(samples, this.sampleRate);
    const hz = frequency >= MIN_HZ && frequency <= MAX_HZ && clarity >= MIN_CLARITY
      ? frequency : null;
    return { time, hz, clarity, rms };
  }
}

/** One frame every ~20 ms, centered in an ~85 ms window at 48 kHz. */
export class PitchStream {
  private readonly window: Float32Array;
  private readonly copy: Float32Array;
  private readonly estimator: PitchEstimator;
  private readonly hop: number;
  private writeIndex = 0;
  private count = 0;
  private previousInput = 0;
  private previousOutput = 0;
  private nextFrame = 0;
  private expectedSamples: number | null = null;
  private readonly highPass: number;

  constructor(private readonly sampleRate: number) {
    const length = 2 ** Math.ceil(Math.log2(sampleRate * 0.062));
    this.hop = Math.round(sampleRate * 0.02);
    this.window = new Float32Array(length);
    this.copy = new Float32Array(length);
    this.estimator = new PitchEstimator(length, sampleRate);
    this.highPass = Math.exp(-2 * Math.PI * 35 / sampleRate);
    this.nextFrame = length;
  }

  push(samples: Float32Array, firstSample: number, onFrame: (frame: PitchFrame) => void): void {
    if (this.expectedSamples !== firstSample) {
      this.count = 0;
      this.writeIndex = 0;
      this.nextFrame = this.window.length;
      this.previousInput = 0;
      this.previousOutput = 0;
    }
    this.expectedSamples = firstSample + samples.length;

    for (let i = 0; i < samples.length; i += 1) {
      const output = this.highPass * (this.previousOutput + samples[i] - this.previousInput);
      this.previousInput = samples[i];
      this.previousOutput = output;
      this.window[this.writeIndex] = output;
      this.writeIndex = (this.writeIndex + 1) % this.window.length;
      this.count += 1;

      if (this.count === this.nextFrame) {
        this.copy.set(this.window.subarray(this.writeIndex));
        this.copy.set(this.window.subarray(0, this.writeIndex), this.window.length - this.writeIndex);
        const center = firstSample + i - (this.window.length - 1) / 2;
        onFrame(this.estimator.measure(this.copy, center / this.sampleRate));
        this.nextFrame += this.hop;
      }
    }
  }
}
