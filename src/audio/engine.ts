import type { Phrase, PitchFrame } from '../model';
import workletUrl from './microphone.worklet.js?url&no-inline';
import { scheduleCountIn, scheduleVocalPhrase, tanpuraBuffer } from './synthesis';

interface CaptureOptions {
  onFrame(frame: PitchFrame): void;
  onError?(error: Error): void;
}

interface ActiveCapture {
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  node: AudioWorkletNode;
  worker: Worker;
  watchdog: number;
}

const FRAME_TIMEOUT = 3000;

interface Drone {
  tonicHz: number;
  source: AudioBufferSourceNode;
  gain: GainNode;
}

export interface ScheduledAudio {
  startAt: number;
  endAt: number;
  finished: Promise<void>;
  cancel(): void;
}

export class AudioEngine {
  private context?: AudioContext;
  private worklet?: Promise<void>;
  private capture?: ActiveCapture;
  private captureRevision = 0;
  private drone?: Drone;
  private droneVolume = 0.45;
  private readonly playbacks = new Set<ScheduledAudio>();

  get currentTime(): number {
    return this.context?.currentTime ?? 0;
  }

  get audioContext(): AudioContext | undefined {
    return this.context;
  }

  async unlock(): Promise<void> {
    if (!this.context || this.context.state === 'closed') {
      if (typeof AudioContext === 'undefined') throw new Error('This browser does not support Web Audio.');
      this.context = new AudioContext({ latencyHint: 'interactive' });
      this.worklet = undefined;
    }
    if (this.context.state !== 'running') await this.context.resume();
  }

  async startCapture({ onFrame, onError }: CaptureOptions): Promise<void> {
    this.stopCapture();
    const revision = this.captureRevision;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone access requires a supported browser on HTTPS or localhost.');
    }

    await this.unlock();
    const context = this.requireContext();
    if (!context.audioWorklet) throw new Error('This browser does not support real-time microphone analysis.');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: { ideal: 1 }, echoCancellation: { ideal: true }, autoGainControl: { ideal: false }, noiseSuppression: { ideal: false } },
      video: false,
    });

    let worker: Worker | undefined;
    let source: MediaStreamAudioSourceNode | undefined;
    let node: AudioWorkletNode | undefined;
    let watchdog: number | undefined;
    try {
      if (this.captureRevision !== revision || this.context !== context) {
        throw new DOMException('Microphone request was cancelled.', 'AbortError');
      }
      if (!this.worklet) {
        this.worklet = context.audioWorklet.addModule(workletUrl).catch((error: unknown) => {
          if (this.context === context) this.worklet = undefined;
          throw error;
        });
      }
      await this.worklet;
      if (this.captureRevision !== revision || this.context !== context) {
        throw new DOMException('Microphone request was cancelled.', 'AbortError');
      }
      worker = new Worker(new URL('./pitch-worker.ts', import.meta.url), { type: 'module' });
      source = context.createMediaStreamSource(stream);
      node = new AudioWorkletNode(context, 'isaiverse-microphone', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
        channelCount: 1, channelCountMode: 'explicit',
      });
      const channel = new MessageChannel();
      worker.postMessage({ sampleRate: context.sampleRate, port: channel.port1 }, [channel.port1]);
      node.port.postMessage(channel.port2, [channel.port2]);
      const fail = (message: string) => {
        if (this.captureRevision !== revision) return;
        this.stopCapture();
        onError?.(new Error(message));
      };
      let lastFrameAt = performance.now();
      worker.onmessage = (event: MessageEvent<PitchFrame>) => {
        if (this.captureRevision !== revision) return;
        lastFrameAt = performance.now();
        onFrame(event.data);
      };
      worker.onerror = () => fail('Pitch analysis stopped. Please retry the microphone.');
      worker.onmessageerror = () => fail('Microphone data could not be read. Please retry.');
      node.onprocessorerror = () => fail('The audio processor stopped. Please retry the microphone.');
      stream.getAudioTracks().forEach((track) => {
        track.onended = () => fail('The microphone disconnected. Please try again.');
      });

      watchdog = window.setInterval(() => {
        if (performance.now() - lastFrameAt >= FRAME_TIMEOUT) {
          fail('The microphone stopped sending audio. Check your input and try again.');
        }
      }, 500);
      this.capture = { stream, source, node, worker, watchdog };
      source.connect(node).connect(context.destination);
      this.applyDroneVolume();
    } catch (error) {
      window.clearInterval(watchdog);
      source?.disconnect();
      node?.disconnect();
      node?.port.close();
      worker?.terminate();
      stream.getTracks().forEach((track) => track.stop());
      if (this.capture?.stream === stream) this.capture = undefined;
      throw error;
    }
  }

  stopCapture(): void {
    this.captureRevision += 1;
    const capture = this.capture;
    if (!capture) return;
    this.capture = undefined;
    window.clearInterval(capture.watchdog);
    capture.stream.getTracks().forEach((track) => { track.onended = null; track.stop(); });
    capture.source.disconnect();
    capture.node.disconnect();
    capture.node.port.close();
    capture.worker.terminate();
    this.applyDroneVolume();
  }

  setDrone(tonicHz: number | null, volume = this.droneVolume): void {
    this.droneVolume = Math.max(0, Math.min(volume, 1));
    if (tonicHz !== null && (!Number.isFinite(tonicHz) || tonicHz <= 0)) throw new Error('A positive Shruti frequency is required.');
    if (tonicHz === this.drone?.tonicHz) {
      this.applyDroneVolume();
      return;
    }
    this.stopDrone();
    const context = this.context;
    if (tonicHz === null || !context || context.state === 'closed') return;
    const source = context.createBufferSource();
    const gain = context.createGain();
    gain.gain.value = 0;
    source.buffer = tanpuraBuffer(context, tonicHz);
    source.loop = true;
    source.connect(gain).connect(context.destination);
    source.onended = () => { source.disconnect(); gain.disconnect(); };
    source.start();
    this.drone = { tonicHz, source, gain };
    this.applyDroneVolume();
  }

  playPhrase(phrase: Phrase, tonicHz: number, { startAt, speed = 1 }: { startAt?: number; speed?: number } = {}): ScheduledAudio {
    if (!Number.isFinite(speed) || speed <= 0) throw new Error('Phrase playback requires a positive speed.');
    if (!Number.isFinite(tonicHz) || tonicHz <= 0) throw new Error('Phrase playback requires a positive Shruti frequency.');
    const context = this.requireContext();
    const start = Math.max(startAt ?? 0, context.currentTime + 0.025);
    const nodes = scheduleVocalPhrase(context, context.destination, phrase, tonicHz, start, speed);
    return this.trackSchedule(context, start, start + phrase.duration / speed, nodes);
  }

  playCountIn(beats: number, intervalSeconds: number, startAt?: number): ScheduledAudio {
    const context = this.requireContext();
    const start = Math.max(startAt ?? 0, context.currentTime + 0.025);
    const nodes = scheduleCountIn(context, context.destination, beats, intervalSeconds, start);
    return this.trackSchedule(context, start, start + beats * intervalSeconds, nodes);
  }

  dispose(): void {
    this.stopCapture();
    this.playbacks.forEach((playback) => playback.cancel());
    this.stopDrone();
    const context = this.context;
    this.context = undefined;
    this.worklet = undefined;
    if (context && context.state !== 'closed') void context.close().catch(() => undefined);
  }

  private requireContext(): AudioContext {
    if (!this.context) throw new Error('Start audio with an interaction first.');
    return this.context;
  }

  private applyDroneVolume(): void {
    if (!this.drone || !this.context) return;
    // The quiet capture mix and browser echo cancellation reduce room playback bleed.
    const scale = this.capture ? 0.025 : 0.25;
    this.drone.gain.gain.setTargetAtTime(this.droneVolume * scale, this.currentTime, 0.025);
  }

  private stopDrone(): void {
    const drone = this.drone;
    if (!drone) return;
    this.drone = undefined;
    drone.gain.gain.setTargetAtTime(0, this.currentTime, 0.025);
    drone.source.stop(this.currentTime + 0.15);
  }

  private trackSchedule(context: AudioContext, startAt: number, endAt: number, nodes: AudioScheduledSourceNode[]): ScheduledAudio {
    const timer = context.createConstantSource();
    timer.offset.value = 0;
    timer.connect(context.destination);
    timer.start(startAt);
    timer.stop(endAt);
    let resolve!: () => void;
    const finished = new Promise<void>((done) => { resolve = done; });
    const complete = () => {
      timer.disconnect();
      if (this.playbacks.delete(playback)) resolve();
    };
    const playback = {
      startAt, endAt, finished,
      cancel: () => {
        if (!this.playbacks.has(playback)) return;
        for (const node of nodes) node.stop();
        timer.stop();
        complete();
      },
    };
    timer.onended = complete;
    this.playbacks.add(playback);
    return playback;
  }
}
