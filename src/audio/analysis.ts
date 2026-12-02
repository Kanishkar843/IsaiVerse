import { MAX_SHRUTI_HZ, MIN_SHRUTI_HZ, type Finding, type Phrase, type PitchFrame, type TracePoint } from '../model';
import { hzToCents, usablePitch } from './pitch';

const ON_PITCH_CENTS = 25;
const NEAR_PITCH_CENTS = 55;
const FRAME_SECONDS = 0.02;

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
  const reference = hasExpectedPitch(phrase, time) ? referenceCentsAt(phrase, time) : null;
  if (reference === null) return { time, cents, status: 'uncertain' };
  const error = Math.abs(cents - reference);
  return { time, cents, status: error <= ON_PITCH_CENTS ? 'good' : error <= NEAR_PITCH_CENTS ? 'near' : 'off' };
}

function hasExpectedPitch(phrase: Phrase, time: number): boolean {
  return phrase.notes.some((note) => time >= note.start && time < note.end);
}

type Measured = TracePoint & { cents: number };
type RankedFinding = { finding: Finding; severity: number; highlight: [number, number] };

export interface NoteFeedback {
  index: number;
  swara: string;
  start: number;
  end: number;
  /** Share of the expected note interior represented by clear pitch frames. */
  coverage: number;
  finding: Finding | null;
}

export interface AttemptReport {
  finding: Finding;
  notes: NoteFeedback[];
}

function noteBounds(phrase: Phrase, index: number): { start: number; end: number; swara: string } {
  const note = phrase.notes[index];
  const lead = phrase.notes[index - 1];
  return { start: lead?.start ?? note.start, end: note.end, swara: note.swara };
}

function stableEntry(points: Measured[], cents: number, tolerance: number, start: number, end: number): number | null {
  let first: number | null = null;
  let previous = -Infinity;
  for (const point of points) {
    if (point.time < start || point.time > end) continue;
    if (Math.abs(point.cents - cents) > tolerance) {
      first = null;
      continue;
    }
    if (first === null || point.time - previous > 0.055) first = point.time;
    previous = point.time;
    if (point.time - first >= 0.055) return first;
  }
  return null;
}

function timingFinding(phrase: Phrase, measured: Measured[], index: number): RankedFinding | undefined {
  const note = phrase.notes[index];
  const previous = phrase.notes[index - 1];
  const hasRest = previous ? note.start - previous.end > 0.06 : note.start > 0.06;
  const distance = previous && !hasRest ? Math.abs(previous.cents - note.cents) : Infinity;
  // Continuous pitch alone cannot distinguish two adjacent repetitions of the same swara.
  if (distance < 75) return;
  const duration = note.end - note.start;
  const tolerance = Math.min(75, distance * 0.43);
  const previousBoundary = hasRest ? previous?.end ?? 0 : (previous?.start ?? -0.07) + 0.07;
  const searchStart = Math.max(previousBoundary, note.start - 0.36);
  const searchEnd = Math.min(note.end, note.start + 0.52);
  const observed = stableEntry(measured, note.cents, tolerance, searchStart, searchEnd);
  if (observed === null) return;
  const targetSamples: Measured[] = [];
  for (let time = searchStart; time <= searchEnd; time += FRAME_SECONDS) {
    const cents = hasExpectedPitch(phrase, time) ? referenceCentsAt(phrase, time) : null;
    if (cents !== null) targetSamples.push({ time, cents, status: 'good' });
  }
  const target = stableEntry(targetSamples, note.cents, tolerance, searchStart, searchEnd);
  if (target === null) return;
  const error = observed - target;
  const threshold = Math.max(0.11, duration * 0.18);
  if (Math.abs(error) <= threshold) return;
  const kind = error < 0 ? 'early' : 'late';
  const millis = Math.round(Math.abs(error) * 1000 / 10) * 10;
  const suggestion = hasRest ? 'Leave the pause clear and listen for your entry.'
    : previous ? 'Hold the previous note until the beat.' : 'Wait for the count-in to finish.';
  return {
    finding: { kind, message: kind === 'early'
      ? `You rushed into ${note.swara} by about ${millis} milliseconds. ${suggestion}`
      : `${note.swara} came in about ${millis} milliseconds late. Listen for the beat where it begins.`,
    ...noteBounds(phrase, index), seconds: error },
    severity: Math.abs(error) / threshold,
    highlight: [Math.min(observed, target), Math.max(observed, target) + 0.06],
  };
}

function strongest(findings: RankedFinding[]): RankedFinding | undefined {
  return findings.reduce<RankedFinding | undefined>((current, next) =>
    !current || next.severity > current.severity ? next : current, undefined);
}

function assess(phrase: Phrase, trace: TracePoint[], completed = false): {
  notes: NoteFeedback[];
  findings: RankedFinding[];
} {
  const measured = trace.filter((p): p is Measured => p.cents !== null);
  const findings: RankedFinding[] = [];
  const notes: NoteFeedback[] = [];
  for (let index = 0; index < phrase.notes.length; index += 1) {
    const note = phrase.notes[index];
    const duration = note.end - note.start;
    const margin = Math.min(0.085, duration * 0.17);
    const interiorStart = note.start + margin;
    const interiorEnd = note.end - margin;
    const framesExpected = (interiorEnd - interiorStart) / FRAME_SECONDS;
    const evidence = trace.filter(({ time }) => time >= interiorStart && time <= interiorEnd);
    const body = evidence.filter((point): point is Measured => point.cents !== null);
    const coverage = Math.min(1, body.length / framesExpected);
    const reference = body.map((point) => referenceCentsAt(phrase, point.time) ?? note.cents);
    const deviations = body.map((point, i) => point.cents - reference[i]);
    const context = noteBounds(phrase, index);
    const issues: RankedFinding[] = [];
    const timing = timingFinding(phrase, measured, index);
    if (timing) issues.push(timing);

    const previous = phrase.notes[index - 1];
    const next = phrase.notes[index + 1];
    const guideCurve = phrase.curve.filter(({ time }) => time >= interiorStart && time <= interiorEnd);
    const guideValues = [referenceCentsAt(phrase, interiorStart) ?? note.cents,
      ...guideCurve.map(({ cents }) => cents), referenceCentsAt(phrase, interiorEnd) ?? note.cents];
    const guideSpan = Math.max(...guideValues) - Math.min(...guideValues);
    const matchedNeighbor = guideSpan < 75 && body.length >= 4 && [previous, next].find((neighbor) =>
      neighbor && Math.abs(neighbor.cents - note.cents) >= 80
      && body.filter(({ cents }) => Math.abs(cents - neighbor.cents) <= ON_PITCH_CENTS).length >= body.length * 0.76);

    // A sustained nearby swara is evidence of a missed change, not a cent-precise tuning error.
    if (completed && evidence.length >= framesExpected * 0.7 && (coverage < 0.2 || (matchedNeighbor && !timing))) {
      const message = matchedNeighbor
        ? `I heard ${matchedNeighbor.swara} where ${note.swara} should be. Listen to the step into ${note.swara}, then sing it with the guide.`
        : `I couldn’t make out ${note.swara} in its beat. Listen for where it starts and sing it steadily.`;
      issues.push({ finding: { kind: 'missing', message, ...context }, severity: 1.8, highlight: [note.start, note.end] });
    } else if (body.length >= 4) {
      const center = median(deviations);
      const cents = Math.round(center);
      const sameSide = deviations.filter((offset) => Math.sign(offset) === Math.sign(center) && Math.abs(offset) > ON_PITCH_CENTS).length / deviations.length;
      if (Math.abs(center) > ON_PITCH_CENTS && sameSide >= 0.6 && !timing && !matchedNeighbor) {
        const kind = center < 0 ? 'flat' : 'sharp';
        issues.push({
          finding: { kind, message: `${note.swara} was about ${Math.abs(cents)} cents ${kind}. Aim a little ${kind === 'flat' ? 'higher' : 'lower'} when you sing it again.`, ...context, cents },
          severity: Math.abs(center) / 55,
          highlight: [note.start, note.end],
        });
      }

      // During an authored ornament, a sustained pitch can be centered and still miss the shape.
      const shapeErrors = deviations.map((offset) => Math.abs(offset - center));
      const shapeError = median(shapeErrors);
      const largeErrors = shapeErrors.filter((error) => error > 60).length / shapeErrors.length;
      if (coverage >= 0.48 && !timing && (shapeError > 48 || largeErrors >= 0.35)) {
        const message = guideSpan >= 75
          ? `The glide on ${note.swara} moved differently from the guide. Follow its curve slowly, then land on the note.`
          : `${note.swara} moved around in pitch. Sing it slowly and hold it at the same pitch until the next beat.`;
        issues.push({ finding: { kind: 'unstable', message, ...context },
          severity: Math.max(shapeError / 48, largeErrors / 0.35), highlight: [note.start, note.end] });
      }
    }

    if (completed && issues.length === 0 && evidence.length >= framesExpected * 0.7 && coverage < 0.55) {
      issues.push({ finding: { kind: 'short', message: `I only heard a little of ${note.swara}. Try holding it through its beat.`, ...context },
        severity: 1.2 - coverage / 2, highlight: [note.start, note.end] });
    }
    findings.push(...issues);
    notes.push({ index, swara: note.swara, start: note.start, end: note.end, coverage, finding: strongest(issues)?.finding ?? null });
  }
  return { findings, notes };
}

export function analyzeAttemptReport(frames: PitchFrame[], phrase: Phrase, tonicHz: number): AttemptReport {
  const trace = frames.filter(({ time }) => time >= 0 && time <= phrase.duration)
    .map((frame) => tracePoint(frame, phrase, tonicHz));
  const voiced = trace.filter((point) => point.cents !== null && hasExpectedPitch(phrase, point.time));
  const { findings, notes } = assess(phrase, trace, true);
  if (voiced.length < 6) {
    for (const note of notes) {
      if (note.finding?.kind === 'missing' || note.finding?.kind === 'short') note.finding = null;
    }
  }
  const groundedInContext = notes.filter(({ coverage }) => coverage >= 0.55).length >= Math.min(2, phrase.notes.length - 1);
  const best = strongest(findings.filter(({ finding }) => {
    if (finding.kind !== 'missing' && finding.kind !== 'short') return true;
    return groundedInContext && voiced.length >= 6;
  }));
  if (best) return { finding: best.finding, notes };

  const insufficient = (message: string): AttemptReport => ({
    finding: { kind: 'insufficient', message, start: 0, end: phrase.duration },
    notes,
  });
  const expectedVoicedSeconds = phrase.notes.reduce((sum, note) => sum + note.end - note.start, 0);
  const smallestUsefulTake = Math.max(5, Math.ceil(expectedVoicedSeconds / FRAME_SECONDS * 0.25));
  if (voiced.length < smallestUsefulTake) {
    return insufficient('I heard too little steady singing to give a correction. Try the phrase again closer to the mic.');
  }
  const incompleteNote = notes.find(({ coverage }) => coverage < 0.55);
  if (incompleteNote) {
    return insufficient(`I did not hear enough of ${incompleteNote.swara}. Try singing all the notes with the count-in.`);
  }
  if (voiced.filter((point) => point.status === 'good').length < voiced.length * 0.75) {
    return insufficient('I could hear your voice, but the notes did not stay steady enough for a specific correction. Try the phrase slowly once more.');
  }
  return { finding: { kind: 'good', message: 'Your sung notes followed the guide. Try one more time to make the phrase feel natural.', start: 0, end: phrase.duration }, notes };
}

export function analyzeAttempt(frames: PitchFrame[], phrase: Phrase, tonicHz: number): Finding {
  return analyzeAttemptReport(frames, phrase, tonicHz).finding;
}

export function analyzeTrace(frames: PitchFrame[], phrase: Phrase, tonicHz: number): TracePoint[] {
  const trace = frames.map((frame) => tracePoint(frame, phrase, tonicHz));
  const highlighted = assess(phrase, trace).findings.filter(({ finding }) =>
    finding.kind === 'early' || finding.kind === 'late' || finding.kind === 'unstable');
  return trace.map((point) => point.cents !== null && point.status !== 'uncertain' && highlighted.some(({ highlight }) =>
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
