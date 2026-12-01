class IsaiVerseMicrophone extends AudioWorkletProcessor {
  constructor() {
    super();
    this.blockSize = Math.max(1, Math.round(sampleRate * 0.02));
    this.batch = new Float32Array(this.blockSize);
    this.pendingSamples = 0;
    this.firstSample = 0;
    this.audioPort = null;
    this.port.onmessage = ({ data }) => { this.audioPort = data; };
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel || !this.audioPort) return true;

    if (this.pendingSamples && currentFrame !== this.firstSample + this.pendingSamples) {
      this.pendingSamples = 0;
    }
    let offset = 0;
    while (offset < channel.length) {
      if (this.pendingSamples === 0) this.firstSample = currentFrame + offset;
      const count = Math.min(channel.length - offset, this.blockSize - this.pendingSamples);
      this.batch.set(channel.subarray(offset, offset + count), this.pendingSamples);
      offset += count;
      this.pendingSamples += count;
      if (this.pendingSamples === this.blockSize) {
        this.audioPort.postMessage({ firstSample: this.firstSample, samples: this.batch }, [this.batch.buffer]);
        this.batch = new Float32Array(this.blockSize);
        this.pendingSamples = 0;
      }
    }

    // Outputs stay silent. The microphone is never routed to speakers.
    return true;
  }
}

registerProcessor('isaiverse-microphone', IsaiVerseMicrophone);
