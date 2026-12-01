import type { Phrase } from '../model';
import { referenceCentsAt } from './analysis';
import { centsToHz } from './pitch';

const vowelFormants: Record<string, [number, number, number]> = {
  a: [760, 1250, 2500],
  e: [465, 2070, 2610],
  i: [300, 2250, 3030],
  o: [475, 840, 2500],
  u: [320, 820, 2290],
};

const articulation: Partial<Record<string, { duration: number; cutoff: number; gain: number }>> = {
  s: { duration: 0.045, cutoff: 4500, gain: 0.10 },
  g: { duration: 0.019, cutoff: 1900, gain: 0.045 },
  p: { duration: 0.027, cutoff: 1450, gain: 0.075 },
  d: { duration: 0.022, cutoff: 2250, gain: 0.055 },
  th: { duration: 0.035, cutoff: 3400, gain: 0.08 },
};

function vocalAir(context: AudioContext): AudioBuffer {
  const rate = context.sampleRate;
  const buffer = context.createBuffer(1, Math.ceil(rate * 0.06), rate);
  const samples = buffer.getChannelData(0);
  let state = 657;
  for (let i = 0; i < samples.length; i += 1) {
    state = (Math.imul(1_664_525, state) + 1_013_904_223) >>> 0;
    samples[i] = state / 2 ** 31 - 1;
  }
  return buffer;
}

function consonantStart(
  context: AudioContext, destination: AudioNode, noise: AudioBuffer, onset: string, time: number, duration: number,
): AudioBufferSourceNode | undefined {
  const params = articulation[onset];
  if (!params) return;
  const end = time + Math.min(params.duration, duration * 0.25);
  const source = context.createBufferSource();
  source.buffer = noise;
  const filter = context.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = params.cutoff;
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0, time);
  envelope.gain.linearRampToValueAtTime(params.gain, time + Math.min(0.006, (end - time) / 2));
  envelope.gain.linearRampToValueAtTime(0, end);
  source.connect(filter).connect(envelope).connect(destination);
  source.onended = () => { source.disconnect(); filter.disconnect(); envelope.disconnect(); };
  source.start(time);
  source.stop(end);
  return source;
}

function vocalWave(context: AudioContext, hz: number, vowel: string): PeriodicWave {
  const formants = vowelFormants[vowel.toLowerCase().charAt(0)] ?? vowelFormants.a;
  const harmonics = Math.min(36, Math.floor((context.sampleRate / 2 - 1000) / hz));
  const partials = new Float32Array(harmonics + 1);
  for (let i = 1; i <= harmonics; i += 1) {
    const pitch = hz * i;
    const weight = 0.2 + formants.reduce((sum, center, index) => {
      const bandwidth = [190, 235, 290][index];
      return sum + [1.1, 0.82, 0.30][index] * Math.exp(-(((pitch - center) / bandwidth) ** 2));
    }, 0);
    partials[i] = weight / i ** 0.85;
  }
  partials[1] = Math.max(0.44, partials[1]);
  return context.createPeriodicWave(new Float32Array(partials.length), partials);
}

export function scheduleVocalPhrase(
  context: AudioContext, destination: AudioNode, phrase: Phrase, tonicHz: number, startAt: number, speed: number,
): AudioScheduledSourceNode[] {
  const noise = vocalAir(context);
  return phrase.notes.flatMap((note): AudioScheduledSourceNode[] => {
    const start = startAt + note.start / speed;
    const end = startAt + note.end / speed;
    const duration = end - start;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    const mouth = context.createBiquadFilter();
    mouth.type = 'lowpass';
    const syllable = (note.syllable ?? note.swara).toLowerCase();
    const onset = syllable.startsWith('th') ? 'th' : syllable[0];
    const nasal = onset === 'm' || onset === 'n';
    mouth.frequency.setValueAtTime(nasal ? 650 : 7000, start);
    mouth.frequency.exponentialRampToValueAtTime(7000, start + Math.min(0.05, duration * 0.25));
    const noteHz = centsToHz(note.cents, tonicHz);
    oscillator.setPeriodicWave(vocalWave(context, noteHz, note.vowel ?? 'a'));
    oscillator.frequency.setValueAtTime(centsToHz(referenceCentsAt(phrase, note.start) ?? note.cents, tonicHz), start);
    for (const point of phrase.curve) {
      if (point.time <= note.start || point.time >= note.end) continue;
      oscillator.frequency.exponentialRampToValueAtTime(centsToHz(point.cents, tonicHz), startAt + point.time / speed);
    }
    oscillator.frequency.exponentialRampToValueAtTime(centsToHz(referenceCentsAt(phrase, note.end) ?? note.cents, tonicHz), end);

    envelope.gain.setValueAtTime(0, start);
    const onsetSeconds = articulation[onset]?.duration ?? (nasal ? 0.035 : 0.024);
    envelope.gain.linearRampToValueAtTime(0.23, start + Math.min(onsetSeconds, duration * 0.25));
    envelope.gain.linearRampToValueAtTime(0.18, start + duration * 0.67);
    envelope.gain.linearRampToValueAtTime(0, end);
    oscillator.connect(mouth).connect(envelope).connect(destination);
    oscillator.onended = () => {
      oscillator.disconnect();
      mouth.disconnect();
      envelope.disconnect();
    };
    oscillator.start(start);
    oscillator.stop(end);
    const consonant = consonantStart(context, destination, noise, onset, start, duration);
    return consonant ? [oscillator, consonant] : [oscillator];
  });
}

export function scheduleCountIn(
  context: AudioContext, destination: AudioNode, beats: number, intervalSeconds: number, startAt: number,
): OscillatorNode[] {
  return Array.from({ length: beats }, (_, i) => {
    const time = startAt + i * intervalSeconds;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.frequency.value = i === 0 ? 1320 : 990;
    envelope.gain.setValueAtTime(0, time);
    envelope.gain.linearRampToValueAtTime(0.13, time + 0.003);
    envelope.gain.linearRampToValueAtTime(0, time + 0.036);
    oscillator.connect(envelope).connect(destination);
    oscillator.onended = () => {
      oscillator.disconnect();
      envelope.disconnect();
    };
    oscillator.start(time);
    oscillator.stop(time + 0.04);
    return oscillator;
  });
}

export function tanpuraBuffer(context: AudioContext, tonicHz: number): AudioBuffer {
  const rate = 16_000;
  const length = 5 * rate;
  const buffer = context.createBuffer(1, length, rate);
  const samples = buffer.getChannelData(0);
  const strings = [tonicHz * 0.75, tonicHz, tonicHz * 1.0015, tonicHz * 0.5];
  for (const [string, frequency] of strings.entries()) {
    const offset = Math.floor(string * length / strings.length);
    for (let i = 0; i < length; i += 1) {
      const time = i / rate;
      const phase = 2 * Math.PI * frequency * time;
      const shape = Math.min(1, time / 0.014) * Math.min(1, (5 - time) / 0.24) * Math.exp(-time * 0.88);
      const shimmer = Math.exp(-time * 1.05);
      const sound = 0.65 * Math.sin(phase) + 0.28 * Math.sin(phase * 2 + 0.5)
        + shimmer * (0.22 * Math.sin(phase * 3) + 0.11 * Math.sin(phase * 4 + 1) + 0.08 * Math.sin(phase * 6));
      samples[(offset + i) % length] += 0.35 * shape * sound;
    }
  }
  return buffer;
}
