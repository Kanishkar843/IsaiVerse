type SpeakOptions = { locale?: string; signal?: AbortSignal };

let finishCurrent: (() => void) | undefined;

export function cancelGuruSpeech(): void {
  if (!finishCurrent) return;
  finishCurrent();
  window.speechSynthesis.cancel();
}

export async function speakGuru(text: string, { locale = 'en-IN', signal }: SpeakOptions = {}): Promise<void> {
  if (typeof window === 'undefined' || !window.speechSynthesis || !window.SpeechSynthesisUtterance || !text.trim()) return;
  if (signal?.aborted) return;

  const engine = window.speechSynthesis;
  // Querying voices during startup wakes discovery in browsers that populate the list asynchronously.
  let available = engine.getVoices();
  if (!available.length) {
    available = await new Promise<SpeechSynthesisVoice[]>((resolve) => {
      const loaded = () => {
        window.clearTimeout(deadline);
        engine.removeEventListener('voiceschanged', loaded);
        signal?.removeEventListener('abort', loaded);
        resolve(engine.getVoices());
      };
      const deadline = window.setTimeout(loaded, 350);
      engine.addEventListener('voiceschanged', loaded, { once: true });
      signal?.addEventListener('abort', loaded, { once: true });
    });
  }
  if (signal?.aborted) return;

  const local = available.filter((voice) => voice.localService);
  const base = locale.toLowerCase().split('-')[0];
  const voice = local.find((candidate) => candidate.lang.toLowerCase() === locale.toLowerCase())
    ?? local.find((candidate) => candidate.lang.toLowerCase().split('-')[0] === base)
    ?? local.find((candidate) => candidate.lang.toLowerCase().startsWith('en'));
  if (!voice) return;

  cancelGuruSpeech();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.rate = 0.93;
  return new Promise((resolve) => {
    const finish = () => {
      window.clearTimeout(deadline);
      signal?.removeEventListener('abort', cancelGuruSpeech);
      utterance.onend = null;
      utterance.onerror = null;
      if (finishCurrent === finish) finishCurrent = undefined;
      resolve();
    };
    const deadline = window.setTimeout(cancelGuruSpeech, 20_000);
    finishCurrent = finish;
    signal?.addEventListener('abort', cancelGuruSpeech, { once: true });
    utterance.onend = finish;
    utterance.onerror = finish;
    try { engine.speak(utterance); } catch { finish(); }
  });
}
