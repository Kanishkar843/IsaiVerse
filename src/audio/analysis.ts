import { MAX_SHRUTI_HZ, MIN_SHRUTI_HZ, type Finding, type Note, type Phrase, type PitchFrame, type TracePoint } from '../model';
import { hzToCents, usablePitch } from './pitch';

const ON_PITCH_CENTS = 25;
const NEAR_PITCH_CENTS = 55;

function median(values: number[]): number {
  const ordered = [...values].sort((a, b) => a - b);
  const mid = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[mid] : (ordered[mid - 1] + ordered[mid]) / 2;
}

export function calibrateTonic(frames: PitchFrame[]): number | null {
  const stable: (PitchFrame & { hz: number })[] = [];
  let tonicHz: number | null = null;
  for (const frame of frames) {
    if (!usablePitch(frame) || frame.hz < MIN_SHRUTI_HZ || frame.hz > MAX_SHRUTI_HZ) {
      stable.length = 0;
      continue;
    }
    const first = stable[0];
    const last = stable.at(-1);
    if (first && last && (frame.time - last.time > 0.09 || Math.abs(hzToCents(frame.hz, first.hz)) > 65)) {
      stable.length = 0;
    }
    stable.push(frame);
    if (stable.length > 1 && frame.time - stable[0].time >= 0.4) {
      const recent = stable.filter((item) => frame.time - item.time <= 0.8);
      const center = median(recent.map((item) => Math.log2(item.hz)));
      const spread = median(recent.map((item) => Math.abs(1200 * (Math.log2(item.hz) - center))));
      if (spread <= 22) tonicHz = 2 ** center;
    }
  }
  return tonicHz;
}

export function referenceCentsAt(phrase: Phrase, time: number): number | null {
  const { curve } = phrase;
  if (!curve.length || time < curve[0].time || time > curve[curve.length - 1].time) return null;
  let low = 0;
  let high = curve.length - 1;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (curve[mid].time <= time) low = mid;
    else high = mid;
  }
  const left = curve[low];
  const right = curve[high];
  if (right.time === left.time) return right.cents;
  return left.cents + (right.cents - left.cents) * (time - left.time) / (right.time - left.time);
}

export function tracePoint(frame: PitchFrame, phrase: Phrase, tonicHz: number): TracePoint {
  const { time } = frame;
  if (!usablePitch(frame)) return { time, cents: null, status: 'uncertain' };
  const cents = hzToCents(frame.hz, tonicHz);
  const reference = referenceCentsAt(phrase, time);
  if (reference === null) return { time, cents, status: 'uncertain' };
  const error = Math.abs(cents - reference);
  return { time, cents, status: error <= ON_PITCH_CENTS ? 'good' : error <= NEAR_PITCH_CENTS ? 'near' : 'off' };
}

type Measured = TracePoint & { cents: number };
type RankedFinding = { finding: Finding; severity: number; highlight: [number, number] };

function noteBounds(phrase: Phrase, index: number): { start: number; end: number; swara: string } {
  const note = phrase.notes[index];
  const lead = phrase.notes[index - 1];
  return { start: lead?.start ?? note.start, end: note.end, swara: note.swara };
}

function stableEntry(points: Measured[], note: Note, start: number, end: number): number | null {
  let first: number | null = null;
  let previous = -Infinity;
  for (const point of points) {
    if (point.time < start || point.time > end) continue;
    if (Math.abs(point.cents - note.cents) > 75) {
      first = null;
      continue;
    }
    if (first === null || point.time - previous > 0.055) first = point.time;
    previous = point.time;
    if (point.time - first >= 0.055) return first;
  }
  return null;
}

function assess(phrase: Phrase, trace: TracePoint[]): RankedFinding[] {
  const measured = trace.filter((p): p is Measured => p.cents !== null);
  const findings: RankedFinding[] = [];
  for (let index = 0; index < phrase.notes.length; index += 1) {
    const note = phrase.notes[index];
    const duration = note.end - note.start;
    const padding = Math.min(0.1, duration * 0.2);
    const body = measured.filter((point) => point.time >= note.start + padding && point.time <= note.end - padding);
    const reference = body.map((point) => referenceCentsAt(phrase, point.time) ?? note.cents);
    const deviations = body.map((point, i) => point.cents - reference[i]);
    const context = noteBounds(phrase, index);

    if (body.length >= 4) {
      const center = median(deviations);
      const cents = Math.round(center);
      const span = Math.max(...reference) - Math.min(...reference);
      if (Math.abs(center) > ON_PITCH_CENTS) {
        const kind = center < 0 ? 'flat' : 'sharp';
        findings.push({
          finding: { kind, message: `${note.swara} was about ${Math.abs(cents)} cents ${kind}. Listen for where it settles, then try it slowly.`, ...context, cents },
          severity: Math.abs(center) / 55,
          highlight: [note.start, note.end],
        });
      }

      // During an authored ornament, a sustained pitch can be centered and still miss the shape.
      if (span >= 75) {
        const shapeErrors = deviations.map((offset) => Math.abs(offset - center));
        const shapeError = median(shapeErrors);
        const largeErrors = shapeErrors.filter((error) => error > 60).length / shapeErrors.length;
        if (shapeError > 48 || largeErrors >= 0.35) {
          findings.push({
            finding: { kind: 'unstable', message: `The glide on ${note.swara} moved differently from the guide. Follow its curve slowly, then land on the note.`, ...context },
            severity: Math.max(shapeError / 48, largeErrors / 0.35),
            highlight: [note.start, note.end],
          });
        }
      }
    }

    const previous = phrase.notes[index - 1];
    if (!previous || Math.abs(previous.cents - note.cents) < 120) continue;
    const searchStart = Math.max(previous.start + 0.07, note.start - 0.32);
    const searchEnd = Math.min(note.end - 0.06, note.start + 0.42);
    const observed = stableEntry(measured, note, searchStart, searchEnd);
    if (observed === null) continue;
    const targetSamples: Measured[] = [];
    for (let time = searchStart; time <= searchEnd; time += 0.02) {
      const cents = referenceCentsAt(phrase, time);
      if (cents !== null) targetSamples.push({ time, cents, status: 'good' });
    }
    const target = stableEntry(targetSamples, note, searchStart, searchEnd) ?? note.start;
    const error = observed - target;
    const threshold = Math.max(0.11, duration * 0.18);
    if (Math.abs(error) <= threshold) continue;
    const kind = error < 0 ? 'early' : 'late';
    const millis = Math.round(Math.abs(error) * 1000 / 10) * 10;
    findings.push({
      finding: { kind, message: kind === 'early'
        ? `You rushed into ${note.swara} by about ${millis} milliseconds. Hold the previous note until the beat.`
        : `${note.swara} came in about ${millis} milliseconds late. Listen for the beat where it begins.`, ...context, seconds: error },
      severity: Math.abs(error) / threshold,
      highlight: [Math.min(observed, target), Math.max(observed, target) + 0.06],
    });
  }
  return findings;
}

export function analyzeAttempt(frames: PitchFrame[], phrase: Phrase, tonicHz: number): Finding {
  const trace = frames.filter(({ time }) => time >= 0 && time <= phrase.duration)
    .map((frame) => tracePoint(frame, phrase, tonicHz));
  const voiced = trace.filter((point) => point.cents !== null);
  const smallestUsefulTake = Math.max(5, Math.ceil(phrase.duration * 50 * 0.25));
  if (voiced.length < smallestUsefulTake) {
    return { kind: 'insufficient', message: 'I heard too little steady singing to give a correction. Try the phrase again closer to the mic.', start: 0, end: phrase.duration };
  }
  const findings = assess(phrase, trace);
  const best = findings.reduce<RankedFinding | undefined>((current, next) =>
    !current || next.severity > current.severity ? next : current, undefined);
  if (best) return best.finding;

  const incompleteNote = phrase.notes.find((note) => {
    const duration = note.end - note.start;
    const margin = Math.min(0.075, duration * 0.16);
    const covered = voiced.filter((point) => point.time >= note.start + margin && point.time <= note.end - margin).length;
    return covered < Math.max(3, (duration - 2 * margin) * 50 * 0.55);
  });
  if (incompleteNote) {
    return { kind: 'insufficient', message: `I did not hear enough of ${incompleteNote.swara}. Try singing all the notes with the count-in.`, start: 0, end: phrase.duration };
  }
  if (voiced.filter((point) => point.status === 'good').length < voiced.length * 0.75) {
    return { kind: 'insufficient', message: 'I could hear your voice, but the notes did not stay steady enough for a specific correction. Try the phrase slowly once more.', start: 0, end: phrase.duration };
  }
  return { kind: 'good', message: 'Your sung notes followed the guide. Try one more time to make the phrase feel natural.', start: 0, end: phrase.duration };
}

export function analyzeTrace(frames: PitchFrame[], phrase: Phrase, tonicHz: number): TracePoint[] {
  const trace = frames.map((frame) => tracePoint(frame, phrase, tonicHz));
  const highlighted = assess(phrase, trace).filter(({ finding }) =>
    finding.kind === 'early' || finding.kind === 'late' || finding.kind === 'unstable');
  return trace.map((point) => point.cents !== null && highlighted.some(({ highlight }) =>
    point.time >= highlight[0] && point.time <= highlight[1]) ? { ...point, status: 'off' } : point);
}

export function slicePhrase(phrase: Phrase, start: number, end: number): Phrase {
  const from = Math.max(0, Math.min(start, phrase.duration));
  const to = Math.max(from, Math.min(end, phrase.duration));
  const curve = phrase.curve.filter((point) => point.time > from && point.time < to)
    .map((point) => ({ ...point, time: point.time - from }));
  const first = referenceCentsAt(phrase, from);
  // A correction ending at a note boundary should land on its last swara.
  const endsAtNextNote = phrase.notes.some((note) => note.start === to);
  const last = endsAtNextNote ? (curve.at(-1)?.cents ?? first) : referenceCentsAt(phrase, to);
  if (first !== null) curve.unshift({ time: 0, cents: first });
  if (last !== null && to > from) curve.push({ time: to - from, cents: last });

  return {
    ...phrase,
    id: `${phrase.id}-drill-${from}-${to}`,
    duration: to - from,
    notes: phrase.notes.filter((note) => note.end > from && note.start < to).map((note) => ({
      ...note, start: Math.max(note.start, from) - from, end: Math.min(note.end, to) - from,
    })),
    curve,
    beats: phrase.beats.filter((beat) => beat >= from && beat < to).map((beat) => beat - from),
  };
}
