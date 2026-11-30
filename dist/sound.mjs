import { makeAnalyzer, swaraHz } from './coach.mjs';

export function audioStudio() {
  let context, activeStream, input, analyzer, analyze, buffer, droneGain, droneTimer;
  let plucks = [], droneIndex = 0, nextPluck = 0, micRequest = 0;

  async function ready() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) throw new Error('This browser does not support Web Audio. Open the studio in a current version of Safari or Chrome.');
    context ??= new Audio();
    if (context.state !== 'running') await context.resume();
    return context;
  }

  async function openMic() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access needs a secure browser tab. Open the studio link directly in Safari or Chrome.');
    const request = ++micRequest;
    await ready();
    if (request !== micRequest) return false;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    if (request !== micRequest) {
      stream.getTracks().forEach(track => track.stop());
      return false;
    }
    activeStream = stream;
    try {
      await ready();
      if (request !== micRequest) return false;
      input = context.createMediaStreamSource(activeStream);
      analyzer = context.createAnalyser();
      analyzer.fftSize = 4096;
      buffer = new Float32Array(analyzer.fftSize);
      analyze = makeAnalyzer(context.sampleRate, buffer.length);
      input.connect(analyzer);
      return true;
    } catch (error) {
      if (request === micRequest) closeMic();
      throw error;
    }
  }

  function closeMic() {
    micRequest++;
    activeStream?.getTracks().forEach(track => track.stop());
    input?.disconnect();
    activeStream = input = analyzer = analyze = buffer = null;
  }

  function sample(vowel) {
    if (!analyzer) return { hz: 0, rms: 0, vowel: null };
    analyzer.getFloatTimeDomainData(buffer);
    return analyze(buffer, vowel);
  }

  function voice(hz, time, duration, volume, type = 'sine', destination = context.destination) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = hz;
    oscillator.type = type;
    gain.gain.setValueAtTime(.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(.0002, volume), time + .014);
    gain.gain.exponentialRampToValueAtTime(.0001, time + duration);
    oscillator.connect(gain);
    gain.connect(destination);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
    oscillator.start(time);
    oscillator.stop(time + duration + .01);
    return oscillator;
  }

  function note(tonic, step, time, duration) {
    return voice(swaraHz(tonic, step), time, duration, .18, 'triangle');
  }

  function click(time, strong) {
    return voice(strong ? 1640 : 1310, time, strong ? .075 : .052, strong ? .11 : .065);
  }

  function startDrone(tonic, volume) {
    stopDrone();
    const strings = [tonic * .74915, tonic, tonic, tonic / 2];
    const now = context.currentTime;
    droneGain = context.createGain();
    droneGain.gain.setValueAtTime(0, now);
    droneGain.gain.setTargetAtTime(volume, now, .13);
    droneGain.connect(context.destination);
    droneIndex = 0;
    nextPluck = now + .04;
    function schedule() {
      const now = context.currentTime;
      if (nextPluck < now) nextPluck = now + .035;
      plucks = plucks.filter(pluck => pluck.until > now);
      while (nextPluck < now + .3) {
        const base = strings[droneIndex++ % strings.length];
        const harmonics = [.42, .23, .16, .105, .068, .049, .034];
        for (const [index, amplitude] of harmonics.entries()) {
          const duration = 3.25 - index * .24;
          const oscillator = voice(base * (index + 1) * (1 + index * .00026), nextPluck, duration, amplitude, 'sine', droneGain);
          plucks.push({ oscillator, until: nextPluck + duration + .01 });
        }
        nextPluck += .72;
      }
    }
    schedule();
    droneTimer = setInterval(schedule, 100);
  }

  function stopDrone() {
    clearInterval(droneTimer);
    if (!droneGain) return;
    const oldGain = droneGain;
    const now = context.currentTime;
    oldGain.gain.cancelScheduledValues(now);
    oldGain.gain.setTargetAtTime(0, now, .022);
    for (const pluck of plucks) pluck.oscillator.stop(now + .14);
    setTimeout(() => oldGain.disconnect(), 180);
    droneGain = null;
    plucks = [];
  }

  function droneVolume(volume) {
    droneGain?.gain.setTargetAtTime(volume, context.currentTime, .06);
  }

  return { ready, openMic, closeMic, sample, note, click, startDrone, stopDrone, droneVolume, get time() { return context?.currentTime ?? 0; } };
}
