const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export function cents(hz, target) {
  return hz > 0 && target > 0 ? 1200 * Math.log2(hz / target) : null;
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[index] : (sorted[index - 1] + sorted[index]) / 2;
}

// A YIN tracker for isolated singing. PCM samples are floats from -1 to 1.
// Reuse a tracker for frames from the same audio context.
export function createPitchTracker(sampleRate, frameSize, { vowels = true } = {}) {
  const decimation = Math.max(1, Math.round(sampleRate / 12000));
  const rate = sampleRate / decimation;
  const samples = new Float64Array(Math.floor(frameSize / decimation));
  const firstLag = Math.max(2, Math.floor(rate / 1350));
  const lastLag = Math.min(Math.ceil(rate / 62), Math.floor(samples.length * .47));
  const window = Math.min(samples.length - lastLag, Math.round(rate * .029));
  const curve = new Float64Array(lastLag + 1);
  const estimateVowel = vowels ? makeVowelEstimator(samples, rate) : null;

  return function track(input) {
    if (input.length !== frameSize || window < 32 || lastLag <= firstLag + 2) {
      return { hz: 0, confidence: 0, rms: 0, vowel: null };
    }
    let mean = 0, squareSum = 0;
    for (let i = 0; i < samples.length; i++) {
      let sample = 0;
      for (let j = 0; j < decimation; j++) sample += input[i * decimation + j];
      sample /= decimation;
      samples[i] = sample;
      mean += sample;
      squareSum += sample * sample;
    }
    mean /= samples.length;
    const rms = Math.sqrt(Math.max(0, squareSum / samples.length - mean * mean));
    const unvoiced = { hz: 0, confidence: 0, rms, vowel: null };
    if (!Number.isFinite(rms) || rms < .007) return unvoiced;

    const start = samples.length - lastLag - window;
    let total = 0;
    for (let lag = 1; lag <= lastLag; lag++) {
      let difference = 0;
      for (let i = start; i < start + window; i++) {
        const delta = samples[i] - samples[i + lag];
        difference += delta * delta;
      }
      total += difference;
      curve[lag] = total > 0 ? difference * lag / total : 1;
      // Stop at the first distinct high-clarity trough rather than selecting a subharmonic.
      if (lag > firstLag + 1 && curve[lag - 1] < .18 && curve[lag - 2] > curve[lag - 1] && curve[lag] >= curve[lag - 1]) {
        const left = curve[lag - 2], middle = curve[lag - 1], right = curve[lag];
        const width = left - 2 * middle + right;
        const interpolation = width > 0 ? clamp((left - right) / (2 * width), -.5, .5) : 0;
        const hz = rate / (lag - 1 + interpolation);
        const confidence = 1 - middle;
        const vowel = estimateVowel && hz <= 355 && rms >= .012 && confidence >= .86 ? estimateVowel(hz) : null;
        return { hz, confidence, rms, vowel };
      }
    }
    return unvoiced;
  };
}

function makeVowelEstimator(samples, rate) {
  const order = 12;
  const size = Math.min(samples.length - 1, Math.round(rate * .035));
  if (size <= order) return null;
  const taper = Float64Array.from({ length: size }, (_, i) => .54 - .46 * Math.cos(2 * Math.PI * i / (size - 1)));
  const frame = new Float64Array(size);
  const autocorrelation = new Float64Array(order + 1);
  const frequencies = Array.from({ length: 97 }, (_, i) => 150 + i * 30);
  const bases = frequencies.map(hz => {
    const w = Math.PI * 2 * hz / rate;
    return Array.from({ length: order }, (_, i) => [Math.cos(w * (i + 1)), Math.sin(w * (i + 1))]);
  });

  return function classify(fundamental) {
    const from = samples.length - size - 1;
    for (let i = 0; i < size; i++) frame[i] = (samples[from + i + 1] - .96 * samples[from + i]) * taper[i];
    for (let lag = 0; lag <= order; lag++) {
      let sum = 0;
      for (let i = lag; i < size; i++) sum += frame[i] * frame[i - lag];
      autocorrelation[lag] = sum;
    }
    let error = 1.004 * autocorrelation[0];
    if (error <= 0) return null;
    let predictor = [1];
    for (let i = 1; i <= order; i++) {
      let reflection = -autocorrelation[i];
      for (let j = 1; j < i; j++) reflection -= predictor[j] * autocorrelation[i - j];
      reflection = clamp(reflection / error, -.98, .98);
      const next = [1];
      for (let j = 1; j < i; j++) next.push(predictor[j] + reflection * predictor[i - j]);
      next.push(reflection);
      predictor = next;
      error *= 1 - reflection * reflection;
    }

    const peaks = [];
    let prior = 0, before = 0;
    for (const [i, hz] of frequencies.entries()) {
      let real = 1, imaginary = 0;
      for (let j = 0; j < order; j++) {
        real += predictor[j + 1] * bases[i][j][0];
        imaginary += predictor[j + 1] * bases[i][j][1];
      }
      const magnitude = 1 / (real * real + imaginary * imaginary);
      if (prior > before && prior > magnitude) peaks.push({ hz: hz - 30, magnitude: prior });
      before = prior;
      prior = magnitude;
    }
    const dominant = peaks.filter(p => p.hz >= 240 && p.hz <= 2700).sort((a, b) => b.magnitude - a.magnitude)[0];
    if (!dominant || peaks.length < 2) return null;
    if (dominant.hz >= 750 && dominant.hz <= 1130 &&
      !peaks.some(p => p.hz >= 1180 && p.hz <= 2690 && p.magnitude > dominant.magnitude * .35)) return 'u';

    const first = peaks.find(p => p.hz >= Math.max(210, fundamental * .9) && p.hz <= 960);
    if (!first) return null;
    const second = peaks.find(p => p.hz > Math.max(first.hz + 300, 680) && p.hz <= 2700);
    if (!second) return null;
    const vowelTargets = [['e', 460, 2200], ['u', 330, 950], ['a', 800, 1350]];
    const candidates = vowelTargets.map(([vowel, f1, f2]) => ({
      vowel, distance: Math.hypot(Math.log(first.hz / f1) / .34, Math.log(second.hz / f2) / .28),
    })).sort((a, b) => a.distance - b.distance);
    const [best, alternate] = candidates;
    return best.distance < 1.3 && alternate.distance - best.distance > .4 ? best.vowel : null;
  };
}

const voiced = frame => Number.isFinite(frame.hz) && frame.hz > 0 && frame.confidence >= .78;

export function stableTonic(frames) {
  const last = frames.at(-1)?.time;
  if (!Number.isFinite(last)) return null;
  const recent = frames.filter(f => f.time >= last - 1.2 && voiced(f));
  if (recent.length < 10 || last - recent.at(-1).time > .12) return null;
  const center = median(recent.map(f => f.hz));
  const steady = recent.filter(f => Math.abs(cents(f.hz, center)) <= 34);
  if (steady.length < Math.max(10, recent.length * .8)) return null;
  if (steady.at(-1).time - steady[0].time < .58) return null;
  if (steady.some((frame, i) => i > 0 && frame.time - steady[i - 1].time > .16)) return null;
  return median(steady.map(f => f.hz));
}

export function referenceHz(tonic, note, progressFraction = 0) {
  let offset = 0;
  if (note.contour?.length) {
    const fraction = clamp(progressFraction, 0, 1);
    const high = note.contour.findIndex(([at]) => at >= fraction);
    if (high <= 0) offset = note.contour[high === 0 ? 0 : note.contour.length - 1][1];
    else {
      const [t0, y0] = note.contour[high - 1], [t1, y1] = note.contour[high];
      offset = y0 + (y1 - y0) * ((fraction - t0) / (t1 - t0));
    }
  }
  return tonic * 2 ** ((note.semis * 100 + offset) / 1200);
}

export function projectFrame({ frame, notes, tonic, beatSeconds }) {
  const beat = frame.time / beatSeconds;
  const index = Math.floor(beat);
  const note = notes[index];
  if (!note || !voiced(frame)) return { index, label: note?.label ?? null, cents: null, tone: 'unscored' };
  const error = cents(frame.hz, referenceHz(tonic, note, beat - index));
  const distance = Math.abs(error);
  return { index, label: note.label, cents: error, tone: distance <= 25 ? 'green' : distance <= 50 ? 'amber' : 'red' };
}

function detectedAttacks(frames) {
  const events = [];
  let previous = null;
  let wasVoiced = false;
  for (let i = 0; i < frames.length - 1; i++) {
    const frame = frames[i];
    const next = frames[i + 1];
    if (!voiced(frame)) {
      if (!voiced(next)) wasVoiced = false;
      previous = frame;
      continue;
    }
    if (voiced(next)) {
      const fresh = !wasVoiced;
      const jump = previous?.hz > 0 && Math.abs(cents(frame.hz, previous.hz)) > 80;
      const swell = previous?.rms > .01 && frame.rms > Math.max(.032, previous.rms * 2.3);
      if ((fresh || jump || swell) && (!events.length || frame.time - events.at(-1) > .12)) events.push(frame.time);
      wasVoiced = true;
    }
    previous = frame;
  }
  return events;
}

function detectableVowel(frames) {
  const votes = frames.map(f => f.vowel).filter(Boolean);
  return ['e', 'u', 'a'].find(vowel => votes.filter(v => v === vowel).length >= Math.max(4, votes.length * .7)) ?? null;
}

function contourError(frames, note, tonic, start, beat) {
  if (!note.contour || note.contour.length < 3) return null;
  const bins = Array.from({ length: 5 }, () => []);
  for (const frame of frames) {
    const fraction = (frame.time - start) / beat;
    const index = clamp(Math.floor(fraction * bins.length), 0, bins.length - 1);
    bins[index].push(cents(frame.hz, referenceHz(tonic, note, fraction)));
  }
  if (bins.some(bin => bin.length < 2)) return null;
  const offsets = bins.map(median);
  const center = median(offsets);
  const deviations = offsets.map(n => Math.abs(n - center)).sort((a, b) => a - b);
  return Math.round(deviations[3]);
}

export function scoreTake({ frames, notes, tonic, beatSeconds }) {
  const attacksByNote = notes.map(() => null);
  const features = notes.map(() => []);
  for (const event of detectedAttacks(frames)) {
    const index = Math.max(0, Math.round(event / beatSeconds));
    const difference = event - index * beatSeconds;
    if (index >= notes.length || Math.abs(difference) > beatSeconds * .46) continue;
    if (attacksByNote[index] === null || Math.abs(difference) < Math.abs(attacksByNote[index])) attacksByNote[index] = difference;
  }
  for (const frame of frames) {
    const beat = frame.time / beatSeconds;
    const index = Math.floor(beat);
    if (features[index] && voiced(frame)) features[index].push(frame);
  }

  const timingTolerance = Math.max(80, Math.min(160, 180 * beatSeconds));
  const candidates = [];
  const results = notes.map((note, index) => {
    const start = index * beatSeconds;
    const samples = features[index];
    const center = samples.filter(frame => frame.time >= start + beatSeconds * .2 && frame.time <= start + beatSeconds * .84);
    const measuredPitch = center.length >= 3 ? Math.round(median(center.map(f => cents(f.hz, referenceHz(tonic, note, (f.time - start) / beatSeconds))))) : null;
    const timingMs = attacksByNote[index] === null ? null : Math.round(attacksByNote[index] * 1000);
    const measuredContour = contourError(samples, note, tonic, start, beatSeconds);
    const vowel = note.vowel ? detectableVowel(center) : null;

    function suggest(kind, direction, amount, priority) {
      candidates.push({ kind, index, label: note.label, direction, amount, priority });
    }

    if (measuredPitch !== null && Math.abs(measuredPitch) > 25) suggest('pitch', measuredPitch < 0 ? 'flat' : 'sharp', Math.abs(measuredPitch), Math.abs(measuredPitch) / 25);
    if (timingMs !== null && Math.abs(timingMs) > timingTolerance) suggest('rhythm', timingMs < 0 ? 'early' : 'late', Math.abs(timingMs), Math.abs(timingMs) / timingTolerance);
    if (measuredContour !== null && measuredContour > 40) suggest('gamaka', 'contour', measuredContour, measuredContour / 40);
    if (vowel && vowel !== note.vowel) suggest('vowel', note.vowel, null, 1);
    return {
      index, label: note.label, cents: measuredPitch, timingMs, contourError: measuredContour,
      vowel, expectedVowel: note.vowel ?? null, voicedFrames: center.length,
      vowelMatches: vowel ? vowel === note.vowel : null,
    };
  });
  const focus = candidates.sort((a, b) => b.priority - a.priority)[0] ?? null;
  if (focus) delete focus.priority;
  return { notes: results, focus };
}
