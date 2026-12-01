import { speechHints } from './vocabulary';

type SpeechResult = { isFinal: boolean; length: number; [index: number]: { transcript: string } };
type ResultsEvent = { results: ArrayLike<SpeechResult> };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  processLocally?: boolean;
  phrases?: unknown[];
  onresult: ((event: ResultsEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
};
type RecognitionConstructor = {
  new (): Recognition;
  available?: (options: { langs: string[]; processLocally: boolean }) => Promise<string>;
};
type SpeechWindow = Window & {
  SpeechRecognition?: RecognitionConstructor;
  webkitSpeechRecognition?: RecognitionConstructor;
  SpeechRecognitionPhrase?: new (phrase: string, boost: number) => unknown;
};

export type RecognitionOptions = {
  locale?: string;
  allowOnline?: boolean;
  signal?: AbortSignal;
};

// A verified speech provider can use this boundary without coupling commands to the singing microphone.
export type CommandRecognizer = (options?: RecognitionOptions) => Promise<string>;

function speechWindow(): SpeechWindow | undefined {
  return typeof window === 'undefined' ? undefined : window as SpeechWindow;
}

export function isSpeechRecognitionAvailable(): boolean {
  const browser = speechWindow();
  return Boolean(browser?.SpeechRecognition ?? browser?.webkitSpeechRecognition);
}

const recognitionErrors: Record<string, string> = {
  'not-allowed': 'Microphone access was blocked. Check your browser permissions or type the request.',
  'service-not-allowed': 'Voice commands are unavailable for this language or browser. You can type the request or use desktop dictation.',
  'audio-capture': 'The browser could not open your microphone. Check your microphone or type the request.',
  'no-speech': 'I didn’t hear a command. Try saying it again or type it.',
  'language-not-supported': 'This speech language is unavailable in your browser. Try another language or type the request.',
  network: 'Browser speech recognition lost its connection. You can type the request or use desktop dictation.',
};

export const recognizeCommand: CommandRecognizer = async ({ locale = 'en-IN', allowOnline = false, signal } = {}) => {
  signal?.throwIfAborted();
  const browser = speechWindow();
  const RecognitionClass = browser?.SpeechRecognition ?? browser?.webkitSpeechRecognition;
  if (!RecognitionClass) throw new Error('Browser voice commands are unavailable. You can type the request or use desktop dictation.');
  const recognition = new RecognitionClass();
  recognition.lang = locale;
  recognition.continuous = false;
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  if (!allowOnline) {
    if (!('processLocally' in recognition)) throw new Error('This browser needs online speech recognition. You can type the request or use desktop dictation.');
    recognition.processLocally = true;
    const availability = await RecognitionClass.available?.({ langs: [locale], processLocally: true });
    if (availability && availability !== 'available') {
      throw new Error('Local speech recognition is unavailable for this language. You can type the request or use desktop dictation.');
    }
  }

  const Hint = browser?.SpeechRecognitionPhrase;
  if (Hint && 'phrases' in recognition) {
    recognition.phrases = speechHints.map((hint) => new Hint(hint, 4));
  }
  signal?.throwIfAborted();

  return new Promise<string>((resolve, reject) => {
    let transcript = '';
    const timeout = window.setTimeout(() => fail(new Error('The command timed out. Try speaking again or type your request.')), 20_000);
    const cleanup = () => {
      window.clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
      recognition.onend = null;
      recognition.onresult = null;
      recognition.onerror = null;
    };
    const fail = (error: unknown) => {
      cleanup();
      try { recognition.abort(); } catch { /* The browser may already have stopped. */ }
      reject(error);
    };
    const onAbort = () => fail(signal?.reason ?? new DOMException('Voice command canceled', 'AbortError'));
    signal?.addEventListener('abort', onAbort, { once: true });

    recognition.onresult = (event) => {
      transcript = Array.from(event.results).filter((result) => result.isFinal)
        .map((result) => result[0]?.transcript ?? '').join(' ').trim();
    };
    recognition.onerror = (event) => fail(new Error(recognitionErrors[event.error] ?? 'Voice recognition stopped. Try again or type the request.'));
    recognition.onend = () => {
      cleanup();
      if (transcript) resolve(transcript);
      else reject(new Error(recognitionErrors['no-speech']));
    };

    try { recognition.start(); } catch (error) { fail(error); }
  });
};
