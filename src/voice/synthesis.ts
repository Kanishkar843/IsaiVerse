type SpeakOptions = { locale?: string; signal?: AbortSignal; audioContext?: AudioContext };

let currentSpeech: AbortController | undefined;

export function cancelGuruSpeech(): void {
  currentSpeech?.abort();
}

async function speakFromServer(text: string, context: AudioContext, signal: AbortSignal): Promise<boolean> {
  const request = new AbortController();
  const abort = () => request.abort();
  if (signal.aborted) return false;
  signal.addEventListener('abort', abort, { once: true });
  const timeout = window.setTimeout(abort, 4000);
  let wave: ArrayBuffer;
  try {
    const response = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: request.signal,
      cache: 'no-store',
      redirect: 'error',
    });
    if (!response.ok || response.headers.get('Content-Type') !== 'audio/wav') return false;
    wave = await response.arrayBuffer();
  } catch {
    return false;
  } finally {
    window.clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
  try {
    const audio = await context.decodeAudioData(wave);
    if (signal.aborted || context.state !== 'running') return false;

    const source = context.createBufferSource();
    source.buffer = audio;
    source.connect(context.destination);
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        window.clearTimeout(deadline);
        source.onended = null;
        source.disconnect();
        signal.removeEventListener('abort', stop);
      };
      const finish = () => { cleanup(); resolve(); };
      const stop = () => {
        try { source.stop(); } finally { finish(); }
      };
      const deadline = window.setTimeout(stop, Math.ceil(audio.duration * 1000) + 600);
      signal.addEventListener('abort', stop, { once: true });
      source.onended = finish;
      try { source.start(); } catch (error) { cleanup(); reject(error); }
    });
    return true;
  } catch {
    return false;
  }
}

async function speakOnDevice(text: string, locale: string, signal: AbortSignal): Promise<void> {
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance || signal.aborted) return;
  const engine = window.speechSynthesis;
  let available = engine.getVoices();
  if (!available.length) {
    available = await new Promise<SpeechSynthesisVoice[]>((resolve) => {
      const loaded = () => {
        window.clearTimeout(deadline);
        engine.removeEventListener('voiceschanged', loaded);
        signal.removeEventListener('abort', loaded);
        resolve(engine.getVoices());
      };
      const deadline = window.setTimeout(loaded, 350);
      engine.addEventListener('voiceschanged', loaded, { once: true });
      signal.addEventListener('abort', loaded, { once: true });
    });
  }
  if (signal.aborted) return;

  const local = available.filter((voice) => voice.localService);
  const language = locale.toLowerCase();
  const base = language.split('-')[0];
  const voice = local.find((candidate) => candidate.lang.toLowerCase() === language)
    ?? local.find((candidate) => candidate.lang.toLowerCase().split('-')[0] === base);
  if (!voice) return;

  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.rate = 0.93;
  await new Promise<void>((resolve) => {
    const finish = () => {
      window.clearTimeout(deadline);
      signal.removeEventListener('abort', stop);
      utterance.onend = null;
      utterance.onerror = null;
      resolve();
    };
    const stop = () => { finish(); engine.cancel(); };
    const deadline = window.setTimeout(stop, 20_000);
    signal.addEventListener('abort', stop, { once: true });
    utterance.onend = finish;
    utterance.onerror = finish;
    try { engine.speak(utterance); } catch { finish(); }
  });
}

export async function speakGuru(text: string, { locale = 'en-IN', signal, audioContext }: SpeakOptions = {}): Promise<void> {
  if (typeof window === 'undefined' || signal?.aborted || !text.trim()) return;
  cancelGuruSpeech();
  const playback = new AbortController();
  currentSpeech = playback;
  const cancel = () => playback.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  const playbackSignal = playback.signal;
  try {
    const isEnglish = locale.toLowerCase().split('-')[0] === 'en';
    if (import.meta.env.VITE_LOCAL_TTS === 'true' && isEnglish && audioContext?.state === 'running') {
      if (await speakFromServer(text, audioContext, playbackSignal)) return;
    }
    await speakOnDevice(text, locale, playbackSignal);
  } finally {
    signal?.removeEventListener('abort', cancel);
    if (currentSpeech === playback) currentSpeech = undefined;
  }
}
