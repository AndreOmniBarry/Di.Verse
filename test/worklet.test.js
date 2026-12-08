'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createProcessor(rate = 48000, options = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../public/worklets/pcm-processor.js'), 'utf8');
  let Processor;
  class AudioWorkletProcessorMock {
    constructor() {
      this.port = {
        messages: [],
        postMessage(message) { this.messages.push(message); },
      };
    }
  }
  const context = {
    AudioWorkletProcessor: AudioWorkletProcessorMock,
    sampleRate: rate,
    Float32Array,
    Int16Array,
    Math,
    registerProcessor(name, Klass) {
      assert.equal(name, 'pcm-processor');
      Processor = Klass;
    },
  };
  vm.runInNewContext(source, context, { filename: 'pcm-processor.js' });
  assert.ok(Processor, 'worklet registers its processor');
  return new Processor({ processorOptions: options });
}

function feed(processor, rate, seconds, amplitude, channels = 1) {
  const blockSize = 128;
  const blocks = Math.ceil(rate * seconds / blockSize);
  const left = new Float32Array(blockSize);
  const right = new Float32Array(blockSize);
  left.fill(channels === 1 ? amplitude : 0);
  right.fill(channels === 1 ? 0 : amplitude);
  for (let i = 0; i < blocks; i++) {
    processor.process([channels === 1 ? [left] : [left, right]]);
  }
}

test('worklet keeps a spoken phrase intact until a natural pause and emits 16 kHz PCM', () => {
  const rate = 48000;
  const processor = createProcessor(rate, { minSeconds: 2.5, maxSeconds: 8 });
  feed(processor, rate, 3.2, 0.04);
  feed(processor, rate, 0.8, 0);
  const chunks = processor.port.messages.filter(message => message.pcm instanceof ArrayBuffer);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].sampleRate, 16000);
  const pcm = new Int16Array(chunks[0].pcm);
  assert.ok(pcm.length >= 48000 && pcm.length <= 64000, 'roughly 3.2 seconds of mono audio retained');
  assert.ok(pcm.some(sample => Math.abs(sample) > 1000), 'speech samples remain in the PCM output');
});

test('first useful utterance flushes promptly, then Groq batching resumes', () => {
  const rate = 48000;
  const processor = createProcessor(rate, { minSeconds: 6, maxSeconds: 20 });

  // The provider config can arrive before any audio. Keep the first utterance
  // on the short startup threshold, then restore the provider's six-second
  // minimum for the remainder of the session.
  processor.port.onmessage({
    data: { type: 'CONFIG', chunk: { minSeconds: 6, maxSeconds: 20 } }
  });

  feed(processor, rate, 1.2, 0.04);
  feed(processor, rate, 0.8, 0);
  assert.equal(chunksOf(processor).length, 1, 'the first short scripture reference is sent after its natural pause');

  feed(processor, rate, 3.2, 0.04);
  feed(processor, rate, 0.8, 0);
  assert.equal(chunksOf(processor).length, 1, 'later short phrases remain batched for Groq efficiency');

  feed(processor, rate, 3.2, 0.04);
  feed(processor, rate, 0.8, 0);
  assert.equal(chunksOf(processor).length, 2, 'the later batch is sent once six seconds of speech have accumulated');
});

test('worklet accepts provider chunk settings after microphone capture has started', () => {
  const rate = 48000;
  const processor = createProcessor(rate, { minSeconds: 6, maxSeconds: 20 });

  // Simulate /api/transcribe/config resolving after the processor is already
  // running. The settings must update this live instance without a rebuild.
  assert.equal(typeof processor.port.onmessage, 'function');
  processor.port.onmessage({
    data: { type: 'CONFIG', chunk: { minSeconds: 2.5, maxSeconds: 8 } }
  });

  feed(processor, rate, 3.2, 0.04);
  feed(processor, rate, 0.8, 0);
  const chunks = processor.port.messages.filter(message => message.pcm instanceof ArrayBuffer);
  assert.equal(chunks.length, 1, 'the updated minimum allows a natural-pause chunk');
  assert.equal(chunks[0].sampleRate, 16000);
});

test('worklet downmixes a voice on the right channel instead of dropping it', () => {
  const rate = 44100;
  const processor = createProcessor(rate, { minSeconds: 2.5, maxSeconds: 8 });
  feed(processor, rate, 3, 0.04, 2);
  feed(processor, rate, 0.8, 0, 2);
  const chunk = processor.port.messages.find(message => message.pcm instanceof ArrayBuffer);
  assert.ok(chunk, 'stereo input produces a speech chunk');
  assert.equal(chunk.sampleRate, 16000);
  const pcm = new Int16Array(chunk.pcm);
  assert.ok(pcm.some(sample => Math.abs(sample) > 500), 'right channel reaches the mono transcript audio');
});

test('worklet exposes a real 10 Hz meter and raises its threshold above quiet room noise', () => {
  const rate = 48000;
  const processor = createProcessor(rate, { minSeconds: 2.5, maxSeconds: 8 });
  feed(processor, rate, 2, 0.003, 1);
  const levels = processor.port.messages.filter(message => typeof message.level === 'number');
  assert.ok(levels.length >= 18 && levels.length <= 22, 'level updates stay near ten per second');
  assert.ok(levels[levels.length - 1].noiseFloor > 0.0015, 'ambient floor learns the room');
  assert.ok(levels[levels.length - 1].threshold > 0.0035, 'speech threshold rises above the measured ambient floor');

  feed(processor, rate, 3, 0.04, 1);
  feed(processor, rate, 0.8, 0, 1);
  assert.ok(processor.port.messages.some(message => message.pcm instanceof ArrayBuffer), 'a louder voice still crosses the adaptive threshold');
});

// Feeds a sequence of [seconds, amplitude] segments (mono)
function feedSegments(processor, rate, segments) {
  const blockSize = 128;
  const block = new Float32Array(blockSize);
  let produced = 0;
  for (const [seconds, amplitude] of segments) {
    const blocks = Math.round(rate * seconds / blockSize);
    block.fill(amplitude);
    for (let i = 0; i < blocks; i++) { processor.process([[block]]); produced += blockSize; }
  }
  return produced;
}
const chunksOf = processor => processor.port.messages.filter(m => m.pcm instanceof ArrayBuffer).map(m => new Int16Array(m.pcm));

test('a forced cut in continuous speech lands in the nearest quiet moment, not mid-word, and loses nothing', () => {
  const rate = 48000;
  const processor = createProcessor(rate, { minSeconds: 2.5, maxSeconds: 8 });
  // 7.3 s of speech, a 150 ms breath (too short to end the sentence), speech to 10 s, then a pause
  feedSegments(processor, rate, [[7.3, 0.05], [0.15, 0.0008], [2.55, 0.05], [1.0, 0]]);
  const chunks = chunksOf(processor);
  assert.equal(chunks.length, 2, 'the long passage is sent as two chunks');
  const firstSeconds = chunks[0].length / 16000;
  assert.ok(firstSeconds >= 7.25 && firstSeconds <= 7.5, `first chunk ends in the breath at ~7.3-7.45 s, not at the 8 s limit (got ${firstSeconds.toFixed(3)} s)`);
  const total = chunks.reduce((n, c) => n + c.length, 0) / 16000;
  assert.ok(total >= 10.0 - 0.05, `no audio is lost at the cut (${total.toFixed(3)} s of the 10 s of speech and breath kept)`);
  assert.ok(Math.abs(chunks[1][0]) < 1000, 'the second chunk starts in the quiet moment, not mid-word');
});

test('the soft start of speech is kept when accumulated silence is discarded', () => {
  const rate = 48000;
  const processor = createProcessor(rate, { minSeconds: 2.5, maxSeconds: 8 });
  // 2.45 s of silence, a 0.2 s soft onset (below the start threshold), 3 s of speech, a pause
  feedSegments(processor, rate, [[2.45, 0], [0.2, 0.002], [3.0, 0.05], [1.0, 0]]);
  const chunks = chunksOf(processor);
  assert.equal(chunks.length, 1);
  const soft = chunks[0].filter(s => s > 40 && s < 100).length / 16000;
  assert.ok(soft >= 0.19, `the whole 0.2 s soft onset reaches Whisper (kept ${soft.toFixed(3)} s)`);
});
