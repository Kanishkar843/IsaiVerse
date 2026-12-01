import { afterEach, describe, expect, it, vi } from 'vitest';
import { recognizeCommand } from './recognition';

function mockBrowser(options: { localSupport: boolean; availability?: string }) {
  let latest: RecognitionStub | undefined;
  class RecognitionStub {
    static available = vi.fn(async () => options.availability ?? 'available');
    lang = '';
    phrases: unknown[] = [];
    onend: (() => void) | null = null;
    onresult: ((event: { results: { isFinal: boolean; 0: { transcript: string } }[] }) => void) | null = null;
    start = vi.fn();
    abort = vi.fn();
    constructor() {
      latest = this;
      if (options.localSupport) Object.assign(this, { processLocally: false });
    }
  }
  class Phrase {
    constructor(readonly phrase: string, readonly boost: number) {}
  }
  vi.stubGlobal('window', { SpeechRecognition: RecognitionStub, SpeechRecognitionPhrase: Phrase, setTimeout, clearTimeout });
  return () => latest;
}

afterEach(() => vi.unstubAllGlobals());

describe('browser command recognition', () => {
  it('starts no microphone capture when local recognition is unsupported by default', async () => {
    const session = mockBrowser({ localSupport: false });
    await expect(recognizeCommand()).rejects.toThrow('needs online');
    expect(session()?.start).not.toHaveBeenCalled();
  });

  it('starts no capture when the local recognition language pack is absent', async () => {
    const session = mockBrowser({ localSupport: true, availability: 'downloadable' });
    await expect(recognizeCommand({ locale: 'ta-IN' })).rejects.toThrow('Local speech recognition is unavailable');
    expect(session()?.start).not.toHaveBeenCalled();
  });

  it('returns an editable transcript after the optional online command session ends', async () => {
    const session = mockBrowser({ localSupport: false });
    const result = recognizeCommand({ locale: 'hi-IN', allowOnline: true });
    const active = session();
    expect(active?.lang).toBe('hi-IN');
    expect(active?.phrases).toContainEqual(expect.objectContaining({ phrase: 'Sarali Varisai' }));
    active?.onresult?.({ results: [{ isFinal: true, 0: { transcript: ' phir se dheere ' } }] });
    active?.onend?.();
    await expect(result).resolves.toBe('phir se dheere');
    expect(active?.onresult).toBeNull();
  });

  it('aborts capture and releases callbacks when the practice phase changes', async () => {
    const session = mockBrowser({ localSupport: false });
    const control = new AbortController();
    const result = recognizeCommand({ allowOnline: true, signal: control.signal });
    const active = session();
    control.abort();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    expect(active?.abort).toHaveBeenCalledOnce();
    expect(active?.onend).toBeNull();
  });
});
