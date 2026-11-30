export const SWARAS = ['Sa', 'Ri', 'Ga', 'Ma', 'Pa', 'Dha', 'Ni', 'Sa′'];
export const STEPS = [0, 1, 4, 5, 7, 8, 11, 12];
export const LETTERS = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

export const lessons = {
  sarali: {
    title: 'Sarali Varisai',
    detail: 'Mayamalavagowla · One swara per beat',
    notes: [...Array.from({ length: 8 }, (_, i) => i), ...Array.from({ length: 8 }, (_, i) => 7 - i)],
  },
  tamil: {
    title: 'Vēl Vēl Murugā',
    detail: 'Tamil devotional phrase · Simple practice melody',
    notes: [0, 2, 3, 2, 0],
    words: ['Vēl', 'Vēl', 'Mu', 'Ru', 'Gā'],
    vowels: ['e', 'e', 'u', 'u', 'a'],
  },
};

export const cents = (hz, base) => 1200 * Math.log2(hz / base);
export const midiHz = midi => 440 * 2 ** ((midi - 69) / 12);
export const hzMidi = hz => Math.round(69 + cents(hz, 440) / 100);
export const noteName = midi => LETTERS[midi % 12] + (Math.floor(midi / 12) - 1);
export const swaraHz = (tonic, note) => tonic * 2 ** (STEPS[note] / 12);
export const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));

export function median(values) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function makeAnalyzer(sampleRate, size) {
  const step = Math.max(1, Math.round(sampleRate / 11025));
  const rate = sampleRate / step;
  const samples = new Float32Array(Math.floor(size / step));
  const lagMin = Math.floor(rate / 1250);
  const lagMax = Math.ceil(rate / 55);
  const curve = new Float32Array(lagMax + 1);
  let rms = 0;
  return function analyze(buffer, checkVowel) {
    let energy = 0;
    let previous = 0;
    for (let i = 0; i < samples.length; i++) {
      let sample = 0;
      for (let j = 0; j < step; j++) sample += buffer[i * step + j];
      sample /= step;
      previous += .55 * (sample - previous);
      samples[i] = previous;
      energy += previous * previous;
    }
    rms = Math.sqrt(energy / samples.length);
    const result = { hz: 0, rms, vowel: null };
    if (rms < .006) return result;
    const window = Math.min(samples.length - lagMax, Math.round(rate * .024));
    let total = 0;
    let best = lagMin;
    for (let lag = 1; lag <= lagMax; lag++) {
      let difference = 0;
      for (let i = 0; i < window; i++) {
        const d = samples[i] - samples[i + lag];
        difference += d * d;
      }
      total += difference;
      curve[lag] = total ? difference * lag / total : 1;
      if (lag >= lagMin && curve[lag] < curve[best]) best = lag;
    }
    for (let lag = lagMin; lag < lagMax; lag++) {
      if (curve[lag] < .16 && curve[lag + 1] >= curve[lag]) {
        best = lag;
        break;
      }
    }
    if (best <= lagMin || best >= lagMax || curve[best] > .23) return result;
    const a = curve[best - 1], b = curve[best], c = curve[best + 1];
    const width = a - 2 * b + c;
    const delta = width > 0 ? clamp((a - c) / (2 * width), -.5, .5) : 0;
    result.hz = rate / (best + delta);
    if (checkVowel && result.hz < 360 && rms > .011) result.vowel = estimateVowel(samples, rate, result.hz);
    return result;
  };
}

// Approximate the vocal-tract envelope with linear prediction. Classify clear
// vowel centers only. High fundamentals leave too few harmonics for this check.
function estimateVowel(samples, rate, fundamental) {
  const order = 12;
  const window = Math.min(samples.length - 1, Math.round(rate * .03));
  const start = samples.length - window - 1;
  const data = new Float64Array(window);
  for (let i = 0; i < window; i++) {
    const current = samples[start + i + 1];
    const previous = samples[start + i];
    data[i] = (current - .96 * previous) * (.54 - .46 * Math.cos(2 * Math.PI * i / (window - 1)));
  }
  const corr = new Float64Array(order + 1);
  for (let k = 0; k <= order; k++) {
    for (let i = k; i < window; i++) corr[k] += data[i] * data[i - k];
  }
  let error = corr[0] * 1.002;
  if (error <= 0) return null;
  let coefficients = [1];
  for (let i = 1; i <= order; i++) {
    let reflection = -corr[i];
    for (let j = 1; j < i; j++) reflection -= coefficients[j] * corr[i - j];
    reflection = clamp(reflection / error, -.98, .98);
    const next = coefficients.map((a, j) => j === 0 ? 1 : a + reflection * coefficients[i - j]);
    next.push(reflection);
    coefficients = next;
    error *= 1 - reflection * reflection;
  }
  const peaks = [];
  let last2 = 0, last1 = 0;
  for (let f = 120; f <= 3300; f += 30) {
    const w = 2 * Math.PI * f / rate;
    let real = 1, imaginary = 0;
    for (let j = 1; j <= order; j++) {
      real += coefficients[j] * Math.cos(w * j);
      imaginary -= coefficients[j] * Math.sin(w * j);
    }
    const value = 1 / (real * real + imaginary * imaginary);
    if (last1 > last2 && last1 > value) peaks.push({ hz: f - 30, strength: last1 });
    last2 = last1;
    last1 = value;
  }
  const dominant = peaks.filter(peak => peak.hz >= 220 && peak.hz <= 2800).sort((a, b) => b.strength - a.strength)[0];
  if (!dominant) return null;
  const lowSecond = dominant.hz >= 750 && dominant.hz <= 1120;
  const anyMid = peaks.some(peak => peak.hz >= 1180 && peak.hz <= 1750 && peak.strength > dominant.strength * .24);
  const anyFront = peaks.some(peak => peak.hz >= 1760 && peak.hz <= 2670 && peak.strength > dominant.strength * .33);
  // A high sung fundamental can hide the low resonance of a rounded u.
  if (lowSecond && !anyMid && !anyFront) return 'u';
  const first = peaks.find(peak => peak.hz >= Math.max(210, fundamental * .8) && peak.hz <= 1000)?.hz;
  if (!first) return null;
  const second = peaks.find(peak => peak.hz >= Math.max(first + 320, 650) && peak.hz <= 2750)?.hz;
  if (!second) return null;
  const candidates = [
    ['e', 460, 2200],
    ['u', 330, 950],
    ['a', 800, 1350],
  ].map(([vowel, f1, f2]) => [vowel, Math.hypot(Math.log(first / f1) / .36, Math.log(second / f2) / .33)]);
  candidates.sort((a, b) => a[1] - b[1]);
  return candidates[0][1] < 1.8 && candidates[1][1] - candidates[0][1] > .3 ? candidates[0][0] : null;
}

export function stableTonic(frames) {
  if (frames.length < 14) return null;
  const middle = median(frames.map(frame => frame.hz));
  const inliers = frames.filter(frame => Math.abs(cents(frame.hz, middle)) < 42);
  if (inliers.length < frames.length * .8 || inliers.length < 14) return null;
  if (inliers.at(-1).t - inliers[0].t < .56) return null;
  return median(inliers.map(frame => frame.hz));
}

export function scoreTake(frames, lesson, tonic, beat) {
  const notes = lesson.notes.map((note, index) => {
    const start = index * beat;
    const target = swaraHz(tonic, note);
    const body = frames.filter(frame => frame.hz && frame.t >= start + beat * .19 && frame.t < start + beat * .85);
    const offset = body.length >= 3 ? median(body.map(frame => cents(frame.hz, target))) : null;
    const pitch = offset === null ? null : median(body.map(frame => Math.abs(cents(frame.hz, target))));
    const votes = body.map(frame => frame.vowel).filter(Boolean);
    const winner = ['e', 'u', 'a'].map(vowel => [vowel, votes.filter(v => v === vowel).length]).sort((a, b) => b[1] - a[1])[0];
    const vowel = winner[1] >= 3 && winner[1] > votes.length * .6 ? winner[0] : null;
    return { pitch, offset, vowel, timing: null };
  });

  // Find vowel attacks or note changes close to each beat. The same event
  // can't count twice. A held note across identical beats has no new attack.
  const events = [];
  let previousHz = 0, voiced = 0, unvoiced = 3, previousLevel = 0;
  for (const frame of frames) {
    if (!frame.hz) {
      unvoiced++;
      voiced = 0;
      if (unvoiced >= 2) previousHz = 0;
    } else {
      const attack = !previousHz || (frame.rms > .018 && frame.rms > previousLevel * 2.5 && voiced > 2);
      const change = previousHz && Math.abs(cents(frame.hz, previousHz)) > 72;
      if ((attack || change) && (events.length === 0 || frame.t - events.at(-1) > .12)) events.push(frame.t);
      previousHz = frame.hz;
      voiced++;
      unvoiced = 0;
    }
    previousLevel = frame.rms;
  }
  for (const event of events) {
    const index = Math.max(0, Math.round(event / beat));
    const distance = event - index * beat;
    if (!notes[index] || Math.abs(distance) > beat * .39) continue;
    if (notes[index].timing === null || Math.abs(distance) < Math.abs(notes[index].timing)) notes[index].timing = distance;
  }

  const pitched = notes.filter(note => note.pitch !== null);
  const timed = notes.filter(note => note.timing !== null);
  const vowelChecks = notes.flatMap((note, index) => lesson.vowels?.[index] && note.vowel ? [{ index, match: note.vowel === lesson.vowels[index] }] : []);
  const pitch = pitched.length ? Math.round(100 * notes.filter(note => note.pitch !== null && note.pitch <= 50).length / notes.length) : null;
  const rhythm = timed.length ? Math.round(100 * notes.filter(note => note.timing !== null && Math.abs(note.timing) <= Math.min(.19, beat * .23)).length / notes.length) : null;
  return { notes, pitch, rhythm, pitched: pitched.length, timed: timed.length, vowelChecks };
}
