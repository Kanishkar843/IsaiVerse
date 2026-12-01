import { PitchStream } from './pitch';

self.onmessage = ({ data }: MessageEvent<{ sampleRate: number; port: MessagePort }>) => {
  const tracker = new PitchStream(data.sampleRate);
  data.port.onmessage = ({ data: audio }: MessageEvent<{ firstSample: number; samples: Float32Array }>) => {
    tracker.push(audio.samples, audio.firstSample, (frame) => self.postMessage(frame));
  };
};
