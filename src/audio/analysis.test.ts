import { describe, expect, it } from 'vitest';
import type { Phrase, PitchFrame } from '../model';
import { analyzeAttempt, analyzeTrace, calibrateTonic, referenceCentsAt, slicePhrase, tracePoint } from './analysis';
import { centsToHz, PitchStream } from './pitch';

const TONIC = 196;
const phrase: Phrase = {
  id: 'test', title: 'Sa Ga Pa', duration: 1.8, beats: [0, 0.6, 1.2],
  notes: [
    { swara: 'Sa', cents: 0, start: 0, end: 0.6 },
    { swara: 'Ga', cents: 400, start: 0.6, end: 1.2 },
    { swara: 'Pa', cents: 700, start: 1.2, end: 1.8 },
  ],
  curve: [
    { time: 0, cents: 0 }, { time: 0.599, cents: 0 }, { time: 0.6, cents: 400 },
    { time: 1.199, cents: 400 }, { time: 1.2, cents: 700 }, { time: 1.8, cents: 700 },
  ],
};

function track(duration: number, sound: (time: number, sampleRate: number) => number, sampleRate: number): PitchFrame[] {
  const tracker = new PitchStream(sampleRate);
  const frames: PitchFrame[] = [];
  const total = Math.floor(sampleRate * duration);
  const chunkSize = 913;
  for (let offset = 0; offset < total; offset += chunkSize) {
    const audio = Float32Array.from({ length: Math.min(chunkSize, total - offset) }, (_, i) => sound((offset + i) / sampleRate, sampleRate));
    tracker.push(audio, offset, (frame) => frames.push(frame));
  }
  return frames;
}

function voicedAudio(centsAt: (time: number) => number): (time: number, sampleRate: number) => number {
  let phase = 0;
  return (time, sampleRate) => {
    phase += 2 * Math.PI * centsToHz(centsAt(time), TONIC) / sampleRate;
    return 0.15 * Math.sin(phase) + 0.045 * Math.sin(phase * 2) + 0.025 * Math.sin(phase * 3 + 0.35);
  };
}

function sing(guide: Phrase, deviation: (time: number, target: number) => number, sampleRate = 48_000): PitchFrame[] {
  return track(guide.duration + 0.1, voicedAudio((time) => {
    const target = referenceCentsAt(guide, Math.min(time, guide.duration)) ?? 0;
    return deviation(time, target);
  }), sampleRate);
}

describe('acoustic pitch feedback from generated microphone waveforms', () => {
  it.each([{ detuning: -42, kind: 'flat', rate: 44_100 }, { detuning: 68, kind: 'sharp', rate: 48_000 }] as const)(
    'detects Ga sung $detuning cents $kind at $rate Hz', ({ detuning, kind, rate }) => {
      const frames = sing(phrase, (time, target) => time >= 0.6 && time < 1.2 ? target + detuning : target, rate);
      const result = analyzeAttempt(frames, phrase, TONIC);
      expect(result).toMatchObject({ kind, swara: 'Ga', start: 0, end: 1.2 });
      expect(result.cents).toBeCloseTo(detuning, 0);
      const middle = frames.find((f) => Math.abs(f.time - 0.9) < 0.015)!;
      expect(tracePoint(middle, phrase, TONIC).status).toBe(Math.abs(detuning) > 55 ? 'off' : 'near');
      const drill = slicePhrase(phrase, result.start, result.end);
      expect(drill.notes.map((note) => note.swara)).toEqual(['Sa', 'Ga']);
      expect(drill.curve.at(-1)).toEqual({ time: 1.2, cents: 400 });
    },
  );

  it('recognizes a clear on-pitch take and a stable non-concert-pitch hum', () => {
    expect(analyzeAttempt(sing(phrase, (_, target) => target), phrase, TONIC).kind).toBe('good');
    const frames = track(0.9, voicedAudio(() => -17), 48_000);
    expect(calibrateTonic(frames)).toBeCloseTo(centsToHz(-17, TONIC), 1);
  });

  it('asks for another take when the singer only sings one correct note', () => {
    const sa = voicedAudio(() => 0);
    const firstNoteOnly = track(phrase.duration, (time, rate) => time < 0.58 ? sa(time, rate) : 0, 48_000);
    expect(analyzeAttempt(firstNoteOnly, phrase, TONIC).kind).toBe('insufficient');
  });

  it('keeps silence and broadband noise out of the pitch graph and corrections', () => {
    const quiet = track(phrase.duration, () => 0.001, 48_000);
    let state = 1;
    const noise = track(phrase.duration, () => {
      state = (Math.imul(1_664_525, state) + 1_013_904_223) >>> 0;
      return 0.3 * (state / 2 ** 32 - 0.5);
    }, 48_000);
    for (const frames of [quiet, noise]) {
      expect(frames.every((frame) => frame.hz === null)).toBe(true);
      expect(analyzeAttempt(frames, phrase, TONIC).kind).toBe('insufficient');
      expect(calibrateTonic(frames)).toBeNull();
      expect(tracePoint(frames[20], phrase, TONIC)).toMatchObject({ cents: null, status: 'uncertain' });
    }
  });

  it('marks entering Pa early and makes a bounded Ga to Pa drill', () => {
    const frames = sing(phrase, (time, target) => time >= 1.005 ? 700 : target);
    const finding = analyzeAttempt(frames, phrase, TONIC);
    expect(finding).toMatchObject({ kind: 'early', swara: 'Pa', start: 0.6, end: 1.8 });
    expect(finding.seconds).toBeLessThan(-0.15);
    expect(analyzeTrace(frames, phrase, TONIC).find((p) => p.time > 1.205)).toMatchObject({ status: 'off' });
    const drill = slicePhrase(phrase, finding.start, finding.end);
    expect(drill.notes.map(({ swara }) => swara)).toEqual(['Ga', 'Pa']);
    expect(drill.curve[0]).toEqual({ time: 0, cents: 400 });
  });

  it('identifies loss of the shape of a gamaka even when its midpoint is on pitch', () => {
    const ornament: Phrase = {
      id: 'glide', title: 'Ga', duration: 1, beats: [0],
      notes: [{ swara: 'Ga', cents: 400, start: 0, end: 1 }],
      curve: [{ time: 0, cents: 280 }, { time: 0.5, cents: 520 }, { time: 1, cents: 280 }],
    };
    expect(analyzeAttempt(sing(ornament, (_, target) => target), ornament, TONIC).kind).toBe('good');
    expect(analyzeAttempt(sing(ornament, () => 420), ornament, TONIC)).toMatchObject({ kind: 'unstable', swara: 'Ga' });
  });
});
