import { SWARAS, STEPS, lessons, cents, midiHz, hzMidi, noteName, clamp, swaraHz, stableTonic, scoreTake } from './coach.mjs';
import { audioStudio } from './sound.mjs';

const $ = id => document.getElementById(id);
const audio = audioStudio();
const chart = $('pitch-chart');
const ctx = chart.getContext('2d');
const MIN_MIDI = 48, MAX_MIDI = 72;
const STORAGE = 'isaiverse-studio-v1';

function readSettings() {
  try { return JSON.parse(localStorage.getItem(STORAGE)) || {}; } catch { return {}; }
}

const saved = readSettings();
const state = {
  tonic: saved.tonic >= midiHz(MIN_MIDI) * .97 && saved.tonic <= midiHz(MAX_MIDI) * 1.03 ? saved.tonic : midiHz(60),
  bpm: Number.isInteger(saved.bpm) && saved.bpm >= 40 && saved.bpm <= 100 ? saved.bpm : 60,
  volume: Number.isInteger(saved.volume) && saved.volume >= 0 && saved.volume <= 65 ? saved.volume : 22,
  history: Array.isArray(saved.history) ? saved.history.slice(0, 8) : [],
  lesson: lessons.sarali, key: 'sarali', active: null, drone: false, speech: false, frames: [],
  currentBeat: -1, cursor: null, drill: null,
};

function save() {
  const { tonic, bpm, volume, history } = state;
  try { localStorage.setItem(STORAGE, JSON.stringify({ tonic, bpm, volume, history })); } catch {}
}

function soundButton(button, label, icon) {
  button.querySelector('span').textContent = label;
  button.querySelector('use').setAttribute('href', '#i-' + icon);
}

function status(target, message, error = false) {
  const node = $(target);
  node.textContent = message;
  node.hidden = !message;
  node.classList.toggle('error', error);
}

function explain(error) {
  if (error.name === 'NotAllowedError') return 'Microphone access was blocked. Allow it in your browser site settings and try again.';
  if (error.name === 'NotFoundError') return 'No microphone was found. Connect one and try again.';
  if (error.name === 'NotReadableError' || error.name === 'AbortError') return 'The microphone could not start. Close other apps using it, then retry.';
  return error.message || 'Audio could not start. Try again in this browser tab.';
}

function jump(id) {
  $(id).scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
}

const tonicInput = $('tonic');
for (let midi = MIN_MIDI; midi <= MAX_MIDI; midi++) {
  tonicInput.add(new Option(noteName(midi) + ' · ' + Math.round(midiHz(midi)) + ' Hz', midi));
}

function renderSettings() {
  const midi = clamp(hzMidi(state.tonic), MIN_MIDI, MAX_MIDI);
  tonicInput.value = midi;
  const selected = tonicInput.selectedOptions[0];
  for (const option of tonicInput.options) {
    option.textContent = noteName(Number(option.value)) + ' · ' + Math.round(midiHz(Number(option.value))) + ' Hz';
  }
  selected.textContent = noteName(midi) + ' · ' + state.tonic.toFixed(1) + ' Hz';
  $('current-tonic').textContent = 'Sa · ' + noteName(midi);
  $('current-tonic').title = state.tonic.toFixed(1) + ' Hz';
  $('tonic-down').disabled = midi <= MIN_MIDI || Boolean(state.active);
  $('tonic-up').disabled = midi >= MAX_MIDI || Boolean(state.active);
  $('tempo').value = state.bpm;
  $('tempo-label').value = state.bpm;
  $('volume').value = state.volume;
  $('volume-label').value = state.volume + '%';
  $('drone').setAttribute('aria-checked', state.drone);
}

function updateTonic(hz) {
  state.tonic = hz;
  state.frames = [];
  state.cursor = null;
  $('chart-placeholder').textContent = 'Start singing to see your pitch';
  $('chart-placeholder').hidden = false;
  if (state.drone) audio.startDrone(hz, state.volume / 100);
  renderSettings();
  draw();
  save();
}

function renderLesson() {
  const lesson = state.lesson;
  $('active-title').textContent = lesson.title;
  $('active-description').textContent = lesson.detail;
  $('phrase-tools').hidden = !lesson.words;
  if (lesson.words) {
    $('phrase-guide').textContent = lesson.words.join(' · ') + ' — Hold ē and ā. Round your lips for the u sounds.';
  }
  status('speak-status', '');
  $('sequence').replaceChildren();
  for (let i = 0; i < lesson.notes.length; i += 8) {
    const row = document.createElement('div');
    row.className = 'sequence-row';
    if (lesson.notes.length < 8) row.style.gridTemplateColumns = 'repeat(' + lesson.notes.length + ', minmax(0, 1fr))';
    for (const [j, swara] of lesson.notes.slice(i, i + 8).entries()) {
      const note = document.createElement('span');
      note.className = 'note';
      note.textContent = lesson.words?.[i + j] ?? SWARAS[swara];
      note.title = SWARAS[swara];
      row.append(note);
    }
    $('sequence').append(row);
  }
  for (const button of document.querySelectorAll('[data-lesson]')) {
    const selected = button.dataset.lesson === state.key;
    button.textContent = selected ? 'Selected' : 'Select lesson';
    button.setAttribute('aria-pressed', selected);
  }
  state.frames = [];
  state.cursor = null;
  state.currentBeat = -1;
  $('chart-placeholder').hidden = false;
  $('chart-placeholder').textContent = 'Start singing to see your pitch';
  $('feedback').hidden = true;
  status('practice-status', 'Follow the count-in, then sing one syllable per beat.');
  draw();
}

function markBeat(index) {
  if (state.currentBeat === index) return;
  state.currentBeat = index;
  for (const [i, note] of [...$('sequence').querySelectorAll('.note')].entries()) {
    note.classList.toggle('active', i === index);
    if (i === index) note.setAttribute('aria-current', 'step');
    else note.removeAttribute('aria-current');
  }
}

function draw() {
  const w = chart.clientWidth, h = chart.clientHeight;
  if (w < 10 || h < 10) return;
  const scale = Math.min(devicePixelRatio || 1, 2);
  if (chart.width !== Math.round(w * scale) || chart.height !== Math.round(h * scale)) {
    chart.width = Math.round(w * scale);
    chart.height = Math.round(h * scale);
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const { notes } = state.lesson;
  const timePerBeat = 60 / state.bpm;
  const low = Math.min(...notes.map(n => STEPS[n])) - 1.4;
  const high = Math.max(...notes.map(n => STEPS[n])) + 1.4;
  const left = 31, top = 9, bottom = h - 18, width = w - left - 6;
  const x = beats => left + beats * width / notes.length;
  const y = semitones => bottom - (semitones - low) / (high - low) * (bottom - top);
  function line(x1, y1, x2, y2) {
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  }
  ctx.font = '10px Arial, sans-serif';
  ctx.textBaseline = 'middle';
  const used = [...new Set(notes)].sort((a, b) => a - b);
  const labeled = used.length > 5 ? used.filter(n => [0, 2, 4, 6, 7].includes(n)) : used;
  for (const n of labeled) {
    const yy = y(STEPS[n]);
    ctx.strokeStyle = '#4b3a5a';
    ctx.lineWidth = 1;
    line(left, yy, x(notes.length), yy);
    ctx.fillStyle = '#cbbbd3';
    ctx.fillText(SWARAS[n], 3, yy);
  }
  for (let i = 0; i <= notes.length; i++) {
    ctx.strokeStyle = i % 4 === 0 ? '#4b3a5a' : '#352840';
    line(x(i), top, x(i), bottom + 1);
    if (i < notes.length && (notes.length < 8 || i % 4 === 0)) {
      ctx.fillStyle = '#cbbbd3';
      ctx.fillText(String(i + 1), x(i) + 2, h - 7);
    }
  }
  ctx.lineWidth = 2.3;
  ctx.strokeStyle = '#a78cbb';
  for (const [i, n] of notes.entries()) line(x(i) + 1, y(STEPS[n]), x(i + 1) - 1, y(STEPS[n]));
  if (state.cursor !== null) {
    ctx.strokeStyle = '#e5c0ff80';
    ctx.lineWidth = 1;
    line(x(state.cursor), top, x(state.cursor), bottom);
  }
  ctx.beginPath();
  let lastTime = -1;
  let lastY = 0;
  for (const frame of state.frames) {
    if (frame.t < 0 || !frame.hz) { lastTime = -1; continue; }
    const xx = x(clamp(frame.t / timePerBeat, 0, notes.length));
    const yy = y(clamp(cents(frame.hz, state.tonic) / 100, low, high));
    if (lastTime < 0 || frame.t - lastTime > .13 || Math.abs(yy - lastY) > (bottom - top) * .66) ctx.moveTo(xx, yy);
    else ctx.lineTo(xx, yy);
    lastTime = frame.t; lastY = yy;
  }
  ctx.strokeStyle = '#f4cb84'; ctx.lineWidth = 2.4; ctx.stroke();
}

function lock({ kind } = {}) {
  const busy = Boolean(kind);
  for (const id of ['tonic', 'tempo', 'clicks', 'tonic-down', 'tonic-up']) $(id).disabled = busy;
  $('listen').disabled = busy && kind !== 'guide';
  $('sing').disabled = busy && kind !== 'take';
  $('calibrate').disabled = busy && kind !== 'calibrate';
  $('drone').disabled = kind === 'calibrate';
  $('speak').disabled = busy;
  $('load-drill').disabled = busy;
  for (const button of document.querySelectorAll('[data-lesson]')) button.disabled = busy;
  if (!busy) renderSettings();
}

function begin(kind) {
  if (state.active || state.speech) return null;
  const session = { kind, timer: null, oscillators: [], cancelled: false };
  state.active = session;
  lock(session);
  return session;
}

function stop(session) {
  if (state.active !== session) return;
  session.cancelled = true;
  clearInterval(session.timer);
  for (const oscillator of session.oscillators) oscillator.stop();
  audio.closeMic();
  $('practice-status').removeAttribute('aria-live');
  if (session.resumeDrone && !document.hidden && state.drone) audio.startDrone(state.tonic, state.volume / 100);
  state.active = null;
  markBeat(-1);
  soundButton($('sing'), 'Start singing', 'mic');
  soundButton($('listen'), 'Listen', 'play');
  soundButton($('calibrate'), 'Calibrate with mic', 'mic');
  lock();
}

async function toggleDrone() {
  if (state.drone) {
    state.drone = false;
    audio.stopDrone();
    renderSettings();
    return;
  }
  try {
    await audio.ready();
    if (document.hidden || state.active?.kind === 'calibrate' || state.drone) return;
    state.drone = true;
    audio.startDrone(state.tonic, state.volume / 100);
    if (!state.active) status('practice-status', 'Use headphones with the drone so the mic hears your voice clearly.');
    renderSettings();
  } catch (error) { status('practice-status', explain(error), true); }
}

async function calibrate() {
  if (state.active?.kind === 'calibrate') {
    stop(state.active);
    status('calibrate-status', 'Calibration stopped.');
    return;
  }
  const session = begin('calibrate');
  if (!session) return;
  session.resumeDrone = state.drone;
  if (state.drone) audio.stopDrone();
  soundButton($('calibrate'), 'Cancel calibration', 'stop');
  status('calibrate-status', 'Allow microphone access, then hum a comfortable Sa.');
  try {
    if (!await audio.openMic() || session.cancelled) return;
    const start = audio.time;
    const frames = [];
    status('calibrate-status', 'Hum one comfortable note and hold it steady.');
    session.timer = setInterval(() => {
      const t = audio.time - start;
      const { hz } = audio.sample(false);
      if (hz && t > .22) frames.push({ t, hz });
      while (frames[0] && frames[0].t < t - 1.15) frames.shift();
      const found = stableTonic(frames);
      if (found >= midiHz(MIN_MIDI) * .97 && found <= midiHz(MAX_MIDI) * 1.03) {
        stop(session);
        updateTonic(found);
        status('calibrate-status', 'Sa set to ' + noteName(hzMidi(found)) + ' · ' + found.toFixed(1) + ' Hz.');
      } else if (t > 8) {
        stop(session);
        status('calibrate-status', found ? 'That note is outside this studio’s C3–C5 range. Try another comfortable note or choose Sa manually.' : 'A steady hum was hard to hear. Try a quiet room, move closer, or choose Sa manually.', true);
      }
    }, 40);
  } catch (error) {
    if (session.cancelled) return;
    stop(session);
    status('calibrate-status', explain(error), true);
  }
}

async function guide() {
  if (state.active?.kind === 'guide') {
    stop(state.active);
    state.cursor = null;
    draw();
    status('practice-status', 'Example stopped.');
    return;
  }
  const session = begin('guide');
  if (!session) return;
  soundButton($('listen'), 'Stop audio', 'stop');
  try {
    await audio.ready();
    if (session.cancelled) return;
    state.frames = [];
    state.cursor = null;
    $('chart-placeholder').hidden = true;
    const beat = 60 / state.bpm;
    const start = audio.time + .09;
    const { notes } = state.lesson;
    for (const [index, swara] of notes.entries()) session.oscillators.push(audio.note(state.tonic, swara, start + index * beat, beat * .84));
    status('practice-status', 'Listen to the melody and follow the highlighted syllables.');
    session.timer = setInterval(() => {
      const t = (audio.time - start) / beat;
      if (t >= notes.length) {
        stop(session);
        state.cursor = null;
        draw();
        status('practice-status', 'Ready to sing when you are.');
      } else if (t >= 0) {
        markBeat(Math.floor(t));
        state.cursor = t;
        draw();
      }
    }, 40);
  } catch (error) {
    stop(session);
    status('practice-status', explain(error), true);
  }
}

async function sing() {
  if (state.active?.kind === 'take') {
    const session = state.active;
    if (session.started && state.frames.some(frame => frame.t >= .15 && frame.hz)) return finishTake(session);
    stop(session);
    state.cursor = null;
    draw();
    $('chart-placeholder').hidden = false;
    $('chart-placeholder').textContent = 'Start singing to see your pitch';
    status('practice-status', 'Take stopped. Start again when you’re ready.');
    return;
  }
  const session = begin('take');
  if (!session) return;
  $('feedback').hidden = true;
  $('chart-placeholder').hidden = false;
  $('chart-placeholder').textContent = 'Waiting for microphone';
  soundButton($('sing'), 'Cancel', 'stop');
  state.frames = [];
  state.cursor = null;
  draw();
  status('practice-status', 'Allow microphone access to start the count-in.');
  try {
    if (!await audio.openMic() || session.cancelled) return;
    soundButton($('sing'), 'Finish take', 'stop');
    const beat = 60 / state.bpm;
    const { notes, vowels } = state.lesson;
    const countIn = 4;
    const countStart = audio.time + .14;
    const start = countStart + countIn * beat;
    const total = countIn + ($('clicks').checked ? notes.length : 0);
    for (let i = 0; i < total; i++) session.oscillators.push(audio.click(countStart + i * beat, i % 4 === 0));
    let lastCount = 0;
    let lastReadout = 0;
    $('practice-status').setAttribute('aria-live', 'off');
    session.timer = setInterval(() => {
      const t = audio.time - start;
      if (t >= notes.length * beat + .08) return finishTake(session);
      if (t < 0) {
        const count = Math.ceil(-t / beat);
        if (count >= 1 && count <= countIn && lastCount !== count) {
          lastCount = count;
          $('chart-placeholder').textContent = 'Count-in · ' + count;
          status('practice-status', 'Get ready. Begin after the count-in.');
        }
      } else {
        session.started = true;
        $('chart-placeholder').hidden = true;
        const index = Math.min(notes.length - 1, Math.floor(t / beat));
        markBeat(index);
        state.cursor = t / beat;
        if (t - lastReadout >= .14 || !lastReadout) {
          lastReadout = t;
          const frame = state.frames.at(-1);
          const delta = frame?.hz ? Math.round(cents(frame.hz, swaraHz(state.tonic, notes[index]))) : null;
          const target = (state.lesson.words?.[index] ?? SWARAS[notes[index]]) + ' · Beat ' + (index + 1) + '/' + notes.length;
          status('practice-status', delta === null ? target : target + ' · ' + (Math.abs(delta) < 15 ? 'On pitch' : (delta > 0 ? '+' : '−') + Math.abs(delta) + ' cents'));
        }
      }
      if (t >= -.35) state.frames.push({ t: t - .022, ...audio.sample(Boolean(vowels)) });
      draw();
    }, 40);
  } catch (error) {
    if (session.cancelled) return;
    stop(session);
    $('chart-placeholder').textContent = 'Microphone unavailable';
    status('practice-status', explain(error), true);
  }
}

function metric(label, value, detail) {
  const element = document.createElement('article');
  element.className = 'metric';
  const title = document.createElement('h3');
  const score = document.createElement('strong');
  const tip = document.createElement('p');
  title.textContent = label;
  score.textContent = value;
  tip.textContent = detail;
  element.append(title, score, tip);
  return element;
}

const vowelGuide = {
  e: 'Hold the ē sound in Vēl. Keep your jaw relaxed and your lips gently spread.',
  u: 'Round your lips lightly for the short u sound in Mu and Ru.',
  a: 'Open your jaw comfortably and sustain the ā sound in Gā.',
};

function chooseDrill(result, lesson, weakPitch, vowelMiss) {
  if (lesson.vowels && vowelMiss && (result.pitch ?? 0) >= 60 && (result.rhythm ?? 0) >= 55) {
    return { name: 'Shape the vowel', text: vowelGuide[lesson.vowels[vowelMiss.index]], indices: [vowelMiss.index, vowelMiss.index, vowelMiss.index], bpm: 45 };
  }
  if (result.rhythm !== null && result.rhythm < 75 && result.rhythm < (result.pitch ?? 0)) {
    const rough = result.notes.findIndex(note => note.timing === null || Math.abs(note.timing) > .18);
    const first = clamp(rough - 1, 0, Math.max(0, lesson.notes.length - 4));
    return { name: 'Lock in the beat', text: 'Tap four steady beats, then sing these syllables at the slower tempo. Give each beat a clear start.', indices: lesson.notes.slice(first, first + 4).map((_, i) => first + i), bpm: Math.max(40, state.bpm - 15) };
  }
  if (weakPitch && (result.pitch ?? 0) < 85) {
    const index = result.notes.indexOf(weakPitch);
    const swara = SWARAS[lesson.notes[index]];
    const direction = weakPitch.offset > 25 ? 'Start a little lower.' : weakPitch.offset < -25 ? 'Start a little higher.' : 'Hold at a steady pitch.';
    return { name: 'Steady ' + swara, text: 'Listen to ' + swara + ', then match it three times. ' + direction, indices: [index, index, index], bpm: Math.max(40, state.bpm - 10) };
  }
  if (lesson.vowels && result.vowelChecks.length < 2) {
    const index = lesson.vowels.indexOf('u');
    return { name: 'Hold a clear u vowel', text: 'Try singing Mu gently at a lower Sa if the vowel check missed it. ' + vowelGuide.u, indices: [index, index, index], bpm: 45 };
  }
  if (result.pitch === null) {
    return { name: 'Start with one swara', text: 'Listen to the first syllable and sing it near the mic. Hold a steady sound through each beat.', indices: [0, 0, 0], bpm: 45 };
  }
  return { name: 'Connect the opening phrase', text: 'Repeat the opening syllables with the same clarity and a slightly quicker beat.', indices: lesson.notes.slice(0, 4).map((_, index) => index), bpm: Math.min(100, state.bpm + 5) };
}

function finishTake(session) {
  stop(session);
  state.cursor = null;
  $('chart-placeholder').hidden = true;
  const lesson = state.lesson;
  const result = scoreTake(state.frames, lesson, state.tonic, 60 / state.bpm);
  status('practice-status', result.pitched ? 'Take complete. Your feedback is below.' : 'No sustained notes detected. Try again closer to the microphone.', !result.pitched);
  const weakPitch = result.notes.filter(note => note.pitch !== null).sort((a, b) => b.pitch - a.pitch)[0];
  const weakIndex = result.notes.indexOf(weakPitch);
  const weakLabel = SWARAS[lesson.notes[weakIndex]];
  const vowelMiss = result.vowelChecks.find(item => !item.match);
  const vowelHits = result.vowelChecks.filter(item => item.match).length;
  $('metrics').replaceChildren(
    metric('Pitch', result.pitch === null ? 'No clear notes' : result.pitch + '%', result.pitch === null ? 'Sustain each swara to give the tracker enough sound.' : 'Within 50 cents on this share of the lesson. ' + (weakPitch.pitch > 50 ? weakLabel + ' was furthest from the target.' : 'The notes heard stayed near the target.')),
    metric('Rhythm', result.rhythm === null ? 'No clear starts' : result.rhythm + '%', result.rhythm === null ? 'Begin each syllable on the beat with a clear attack.' : 'On-time starts as a share of all beats. Clear starts heard on ' + result.timed + ' of ' + lesson.notes.length + ' beats.'),
    lesson.vowels
      ? metric('Pronunciation', result.vowelChecks.length ? vowelHits + '/' + result.vowelChecks.length + ' vowels' : 'No clear vowels', vowelMiss ? vowelGuide[lesson.vowels[vowelMiss.index]] + ' Vowel estimate only.' : result.vowelChecks.length ? 'Estimated from the steadier vowel sounds in your take. Consonants are not assessed.' : 'Try the phrase slowly with a gentle voice. The vowel check needs a clear, steady sound.')
      : metric('Pronunciation', 'Tamil phrase', 'Choose Vēl Vēl Murugā to get feedback on Tamil vowel sounds.'),
  );
  const drill = chooseDrill(result, lesson, weakPitch, vowelMiss);
  state.drill = {
    bpm: drill.bpm,
    lesson: {
      title: drill.name,
      detail: 'Follow-up drill · One syllable per beat',
      notes: drill.indices.map(i => lesson.notes[i]),
      words: lesson.words && drill.indices.map(i => lesson.words[i]),
      vowels: lesson.vowels && drill.indices.map(i => lesson.vowels[i]),
    },
  };
  $('drill-title').textContent = drill.name;
  $('drill-text').textContent = drill.text;
  $('take-label').textContent = lesson.title;
  $('feedback').hidden = false;
  if (result.pitched) {
    state.history.unshift({ lesson: lesson.title, pitch: result.pitch, rhythm: result.rhythm, date: Date.now() });
    state.history = state.history.slice(0, 8);
    save();
    renderHistory();
  }
  draw();
  $('feedback-title').focus({ preventScroll: true });
  jump('feedback');
}

function renderHistory() {
  if (!state.history.length) return;
  const list = document.createElement('ul');
  const timeFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  for (const item of state.history) {
    if (!item || !Number.isFinite(item.date)) continue;
    const row = document.createElement('li');
    const name = document.createElement('strong');
    const stats = document.createElement('span');
    name.textContent = item.lesson;
    stats.textContent = 'Pitch ' + item.pitch + '% · ' + timeFormat.format(item.date);
    row.append(name, stats);
    list.append(row);
  }
  $('history').replaceChildren(list);
}

function selectLesson(key) {
  if (state.active || state.speech) return;
  state.key = key;
  state.lesson = lessons[key];
  renderLesson();
  jump('practice');
}

function speak() {
  const synth = window.speechSynthesis;
  if (state.speech && synth) {
    synth.cancel();
    endSpeech();
    return;
  }
  const tamil = synth?.getVoices().find(voice => voice.localService && /^ta(?:[-_]|$)/i.test(voice.lang));
  if (!tamil) {
    status('speak-status', 'This device has no offline Tamil voice. Use the syllables above and the Listen button for the melody.');
    return;
  }
  const utterance = new SpeechSynthesisUtterance('வேல் வேல் முருகா');
  utterance.voice = tamil;
  utterance.lang = tamil.lang;
  utterance.rate = .72;
  state.speech = true;
  lock({ kind: 'speech' });
  $('speak').disabled = false;
  soundButton($('speak'), 'Stop phrase', 'stop');
  status('speak-status', 'Playing the Tamil phrase.');
  utterance.onend = () => endSpeech();
  utterance.onerror = () => {
    if (state.speech) endSpeech('Tamil speech playback is unavailable on this device.');
  };
  synth.speak(utterance);
}

function endSpeech(message = '') {
  state.speech = false;
  soundButton($('speak'), 'Hear the Tamil phrase', 'volume');
  status('speak-status', message);
  lock();
}

$('hero-start').addEventListener('click', () => { jump('practice'); $('sing').focus({ preventScroll: true }); });
$('focus-settings').addEventListener('click', () => { jump('shruti'); if (!tonicInput.disabled) tonicInput.focus({ preventScroll: true }); });
$('listen').addEventListener('click', guide);
$('sing').addEventListener('click', sing);
$('calibrate').addEventListener('click', calibrate);
$('drone').addEventListener('click', toggleDrone);
$('speak').addEventListener('click', speak);
$('volume').addEventListener('input', event => {
  state.volume = Number(event.target.value);
  $('volume-label').value = state.volume + '%';
  audio.droneVolume(state.volume / 100);
  save();
});
$('tempo').addEventListener('input', event => {
  state.bpm = Number(event.target.value);
  state.frames = [];
  state.cursor = null;
  $('tempo-label').value = state.bpm;
  $('chart-placeholder').textContent = 'Start singing to see your pitch';
  $('chart-placeholder').hidden = false;
  draw();
  save();
});
tonicInput.addEventListener('change', event => { updateTonic(midiHz(Number(event.target.value))); status('calibrate-status', ''); });
for (const [id, change] of [['tonic-down', -1], ['tonic-up', 1]]) {
  $(id).addEventListener('click', () => {
    updateTonic(midiHz(clamp(hzMidi(state.tonic) + change, MIN_MIDI, MAX_MIDI)));
    status('calibrate-status', '');
  });
}
for (const button of document.querySelectorAll('[data-lesson]')) {
  button.addEventListener('click', () => selectLesson(button.dataset.lesson));
}
$('load-drill').addEventListener('click', () => {
  if (!state.drill || state.active || state.speech) return;
  state.key = '';
  state.lesson = state.drill.lesson;
  state.bpm = state.drill.bpm;
  renderSettings();
  renderLesson();
  save();
  jump('practice');
});
function syncNavigation() {
  for (const link of document.querySelectorAll('nav a')) link.classList.toggle('nav-active', link.hash === (location.hash || '#studio'));
}
window.addEventListener('hashchange', syncNavigation);
new ResizeObserver(draw).observe(chart);

function releaseAudio() {
  if (state.active) {
    const kind = state.active.kind;
    stop(state.active);
    if (kind === 'calibrate') status('calibrate-status', 'Calibration paused when you left the tab.');
    else {
      state.cursor = null;
      draw();
      $('chart-placeholder').hidden = false;
      $('chart-placeholder').textContent = 'Start singing to see your pitch';
      status('practice-status', 'Audio paused when you left the tab.');
    }
  }
  if (state.speech) {
    speechSynthesis.cancel();
    endSpeech();
  }
  if (state.drone) {
    state.drone = false;
    audio.stopDrone();
    renderSettings();
  }
}
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAudio(); });
window.addEventListener('pagehide', releaseAudio);

syncNavigation();
renderSettings();
renderLesson();
renderHistory();
