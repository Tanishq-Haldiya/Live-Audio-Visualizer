// AudioWorklet that downmixes incoming audio to mono and posts it to the main thread in 4096-frame chunks.
// Used by SongRecognizer to keep a rolling buffer of recent audio for song identification.
class LavCaptureProcessor extends AudioWorkletProcessor {
    constructor() {
        super();
        this.buffer = new Float32Array(4096);
        this.filled = 0;
    }

    process(inputs) {
        const input = inputs[0];
        if (input && input.length) {
            const left = input[0];
            const right = input[1];
            for (let i = 0; i < left.length; i++) {
                this.buffer[this.filled++] = right ? (left[i] + right[i]) * 0.5 : left[i];
                if (this.filled === this.buffer.length) {
                    const chunk = this.buffer;
                    this.port.postMessage(chunk, [chunk.buffer]);
                    this.buffer = new Float32Array(4096);
                    this.filled = 0;
                }
            }
        }
        return true;
    }
}

registerProcessor('lav-capture', LavCaptureProcessor);
