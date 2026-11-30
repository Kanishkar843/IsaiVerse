import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cents,
  createPitchTracker,
  projectFrame,
  referenceHz,
  scoreTake,
  stableTonic,
} from '../src/dsp.mjs';

const tonic = 220;
const blockSize = 4096;
const hzAt = (hz, offset) => hz * 2 ** (offset / 1200);

function sungTone(hz, rate) {
  return Float32Array.from({ length: blockSize }, (_, i) => {
    const angle = 2 * Math.PI * hz * i / rate;
    return .19 * Math.sin(angle) + .095 * Math.sin(2 * angle + .2) + .05 * Math.sin(3 * angle);
  });
}

function roomNoise() {
  let state = 21458;
  return Float32Array.from({ length: blockSize }, () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return (state / 0x100000000 - .5) * .23;
  });
}

function sampleTimeline(seconds, getSample) {
  return Array.from({ length: Math.round(seconds * 50) }, (_, index) => {
    const time = index / 50;
    const hz = getSample(time);
    return { time, hz, rms: hz ? .18 : 0, confidence: hz ? .98 : 0 };
  });
}

for (const rate of [44_100, 48_000]) {
  test('tracks flat, centered, and sharp harmonic audio at ' + rate + ' Hz', () => {
    const track = createPitchTracker(rate, blockSize);
    for (const base of [110, tonic, 261.63, 392]) {
      for (const offset of [-35, 0, 35]) {
        const estimate = track(sungTone(hzAt(base, offset), rate));
        assert.ok(estimate.hz > 0, 'no pitch at ' + base + ' Hz');
        const measured = cents(estimate.hz, base);
        assert.ok(Math.abs(measured - offset) < 7, base + ' Hz: ' + measured + ' cents, expected ' + offset);
        assert.ok(estimate.confidence > .85);
      }
    }
  });
}

test('silence and nonperiodic noise yield no pitched frame', () => {
  const track = createPitchTracker(48_000, blockSize);
  assert.equal(track(new Float32Array(blockSize)).hz, 0);
  assert.equal(track(roomNoise()).hz, 0);
});

test('calibration locks a steady hum and rejects rapidly alternating pitches', () => {
  const track = createPitchTracker(48_000, blockSize);
  const stable = Array.from({ length: 50 }, (_, index) => ({
    time: index / 50,
    ...track(sungTone(hzAt(tonic, 9 * Math.sin(index)), 48_000)),
  }));
  const fitted = stableTonic(stable);
  assert.ok(fitted > 0);
  assert.ok(Math.abs(cents(fitted, tonic)) < 6);
  const unstable = stable.map((frame, i) => ({ ...frame, hz: i % 2 ? 182 : 278 }));
  assert.equal(stableTonic(unstable), null);
});

test('live trace labels direction by score and leaves silence unscored', () => {
  const notes = [{ label: 'Sa', semis: 0 }];
  for (const [offset, tone] of [[-72, 'red'], [-35, 'amber'], [0, 'green'], [35, 'amber'], [72, 'red']]) {
    const frame = { time: .45, hz: hzAt(tonic, offset), confidence: .97, rms: .18 };
    const point = projectFrame({ frame, notes, tonic, beatSeconds: 1 });
    assert.equal(point.label, 'Sa');
    assert.equal(point.tone, tone);
    assert.ok(Math.abs(point.cents - offset) < .1);
  }
  const silence = projectFrame({ frame: { time: .5, hz: 0, confidence: 0, rms: 0 }, notes, tonic, beatSeconds: 1 });
  assert.equal(silence.tone, 'unscored');
  assert.equal(silence.cents, null);
});

test('take feedback identifies signed pitch errors and positive onset delay', () => {
  const notes = [{ label: 'Ga', semis: 4 }, { label: 'Pa', semis: 7 }];
  const frames = sampleTimeline(2, time => {
    const index = Math.floor(time);
    const progress = time - index;
    if (progress < .14 || progress > .80) return 0;
    return hzAt(referenceHz(tonic, notes[index], progress), index ? 35 : -35);
  });
  const result = scoreTake({ frames, notes, tonic, beatSeconds: 1 });
  assert.ok(Math.abs(result.notes[0].cents + 35) < 4);
  assert.ok(Math.abs(result.notes[1].cents - 35) < 4);
  for (const note of result.notes) {
    assert.equal(typeof note.timingMs, 'number');
    assert.ok(note.timingMs >= 100 && note.timingMs <= 180, 'timing was ' + note.timingMs + ' ms');
  }
});

test('a matched gamaka contour has less shape error than a held note', () => {
  const note = { label: 'Ga', semis: 4, contour: [[0, 0], [.25, -110], [.48, 40], [.76, -100], [1, 0]] };
  function score(getHz) {
    const frames = sampleTimeline(1, time => getHz(time));
    return scoreTake({ frames, notes: [note], tonic, beatSeconds: 1 }).notes[0].contourError;
  }
  const matching = score(progress => referenceHz(tonic, note, progress));
  const held = score(() => hzAt(tonic, note.semis * 100));
  assert.equal(typeof matching, 'number');
  assert.equal(typeof held, 'number');
  assert.ok(matching < 8);
  assert.ok(held - matching > 20);
});

test('an empty take never fabricates feedback', () => {
  const result = scoreTake({ frames: [], notes: [{ label: 'Sa', semis: 0 }], tonic, beatSeconds: 1 });
  assert.equal(result.focus, null);
  assert.equal(result.notes[0].cents, null);
  assert.equal(result.notes[0].timingMs, null);
});
