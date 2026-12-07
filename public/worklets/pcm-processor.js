// Captures mic audio, downsamples to 16 kHz mono Int16 and cuts it into
// utterances at natural pauses. Silent stretches are never sent, so Whisper
// isn't fed silence (its main source of invented text) and a reference like
// "John 3:16" isn't split across two fixed-length chunks.
const OUT_RATE = 16000;
const START_RMS = 0.0035;       // low enough for quiet PA feeds and distant microphones
const RELEASE_RMS = 0.0025;     // hysteresis keeps syllables from chattering on/off
const NOISE_LEARN_ALPHA = 0.002; // slowly learns the room level only between speech bursts
// Defaults; the operator page passes the active provider's values
// (Groq bills each request as 10 s minimum, so it gets longer chunks)
const DEFAULT_MIN_SECONDS = 2.5; // don't cut before this much audio
const DEFAULT_MAX_SECONDS = 8;   // always cut by this point
const PAUSE_SECONDS = 0.65;      // keep small pauses inside one Bible reference together
const MIN_SPEECH_SECONDS = 0.4;  // less speech than this = drop the chunk
// When a chunk must be cut while speech continues (the max length), cut in the
// quietest moment of the last CUT_SEARCH_SECONDS (a breath between words)
// rather than mid-word, and carry the rest into the next chunk: nothing lost.
const CUT_SEARCH_SECONDS = 1.2;
const CUT_MIN_TAIL_SECONDS = 0.15;
// Silence without speech is discarded, but the last PREROLL_SECONDS are kept:
// a soft start of a word (below the speech threshold) belongs to what follows.
const PREROLL_SECONDS = 0.3;

class PCMProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    const configuredMin = Number(opts.minSeconds);
    this._configuredMinSeconds = Number.isFinite(configuredMin) && configuredMin > 0 ? configuredMin : DEFAULT_MIN_SECONDS;
    // Give the first useful utterance after Start a short flush threshold so
    // the opening scripture is not held while six seconds of speech accrues.
    // After that one request, restore the provider's normal batching threshold.
    this._firstChunkPending = true;
    this._minSeconds = Math.min(this._configuredMinSeconds, DEFAULT_MIN_SECONDS);
    this._maxSeconds = opts.maxSeconds || DEFAULT_MAX_SECONDS;
    this._ratio = sampleRate / OUT_RATE; // `sampleRate` is a worklet global
    this._pos = 0;                       // fractional read position for resampling
    this._out = [];
    this._speechSamples = 0;
    this._silenceRun = 0;
    this._levelSamples = 0;
    this._noiseFloor = 0.0015;
    this._speechActive = false;
    this._mono = null;
    this._levels = [];                   // recent blocks: { pos (in _out), rms }
    // Provider settings can arrive after capture has started; applying them
    // live avoids holding the microphone startup on a config HTTP request.
    this.port.onmessage = event => {
      const message = event.data || {};
      if (message.type !== 'CONFIG' || !message.chunk) return;
      const min = Number(message.chunk.minSeconds);
      const max = Number(message.chunk.maxSeconds);
      if (Number.isFinite(min) && min > 0 && min <= 20) {
        this._configuredMinSeconds = min;
        if (!this._firstChunkPending) this._minSeconds = min;
      }
      if (Number.isFinite(max) && max >= this._minSeconds && max <= 60) this._maxSeconds = max;
    };
  }

  process(inputs) {
    const channels = inputs[0];
    if (!channels || !channels[0]) return true;

    // The browser may still deliver stereo even when mono was requested.
    // Average channels before VAD/resampling so a voice panned to the right
    // does not disappear simply because channel zero is quiet.
    let samples = channels[0];
    if (channels.length > 1) {
      if (!this._mono || this._mono.length !== samples.length) this._mono = new Float32Array(samples.length);
      for (let i = 0; i < samples.length; i++) {
        let sum = 0;
        for (let ch = 0; ch < channels.length; ch++) sum += channels[ch][i] || 0;
        this._mono[i] = sum / channels.length;
      }
      samples = this._mono;
    }

    let sumSq = 0;
    for (let i = 0; i < samples.length; i++) sumSq += samples[i] * samples[i];
    const rms = Math.sqrt(sumSq / samples.length);
    const startThreshold = Math.max(START_RMS, Math.min(0.012, this._noiseFloor * 2.5));
    const releaseThreshold = Math.max(RELEASE_RMS, Math.min(0.008, this._noiseFloor * 1.65));
    const isSpeech = rms > (this._speechActive ? releaseThreshold : startThreshold);

    // Learn the ambient floor gradually during non-speech periods. Capping the
    // learned sample prevents loud transient noise from disabling quiet voice.
    if (!this._speechActive && !isSpeech) {
      const ambient = Math.min(rms, 0.02);
      this._noiseFloor += (ambient - this._noiseFloor) * NOISE_LEARN_ALPHA;
    }

    // remember where this block starts in the output and how loud it was
    this._levels.push({ pos: this._out.length, rms });
    const keepFrom = this._out.length - CUT_SEARCH_SECONDS * OUT_RATE;
    while (this._levels.length && this._levels[0].pos < keepFrom) this._levels.shift();

    // Linear-interpolation resample to 16 kHz
    while (this._pos < samples.length - 1) {
      const i = Math.floor(this._pos);
      const f = this._pos - i;
      const s = Math.max(-1, Math.min(1, samples[i] * (1 - f) + samples[i + 1] * f));
      this._out.push(Math.round(s < 0 ? s * 32768 : s * 32767));
      this._pos += this._ratio;
    }
    this._pos -= samples.length;

    const blockOut = samples.length / this._ratio;
    if (isSpeech) {
      this._speechActive = true;
      this._speechSamples += blockOut;
      this._silenceRun = 0;
    } else if (this._speechActive) {
      this._silenceRun += blockOut;
    }

    // Level meter at a true 10 Hz, independent of device sample rate/block size.
    this._levelSamples += samples.length;
    if (this._levelSamples >= sampleRate * 0.1) {
      this._levelSamples %= sampleRate * 0.1;
      this.port.postMessage({
        level: rms,
        speech: isSpeech,
        noiseFloor: this._noiseFloor,
        threshold: this._speechActive ? releaseThreshold : startThreshold,
      });
    }

    const len = this._out.length;
    const pauseEnded = this._speechActive && len >= this._minSeconds * OUT_RATE && this._silenceRun >= PAUSE_SECONDS * OUT_RATE;
    if (pauseEnded) this._flush();
    else if (len >= this._maxSeconds * OUT_RATE) this._cutInSpeech();
    // Long silence with no speech: discard it, keeping a short pre-roll
    else if (this._speechSamples === 0 && len >= DEFAULT_MIN_SECONDS * OUT_RATE) this._reset(PREROLL_SECONDS * OUT_RATE);
    return true;
  }

  // The max length reached while speech goes on: cut at the quietest recent
  // block and keep everything after it for the next chunk
  _cutInSpeech() {
    const len = this._out.length;
    let cut = len, quietest = Infinity;
    const from = len - CUT_SEARCH_SECONDS * OUT_RATE, to = len - CUT_MIN_TAIL_SECONDS * OUT_RATE;
    for (const l of this._levels) if (l.pos >= from && l.pos <= to && l.rms < quietest) { quietest = l.rms; cut = l.pos; }
    const tail = this._out.slice(cut);
    this._out.length = cut;
    this._flush();
    // what follows the cut is still speech in progress
    this._out = tail;
    this._speechActive = tail.length > 0;
    this._speechSamples = tail.length;
    this._levels = [];
  }

  _flush() {
    if (this._speechSamples >= MIN_SPEECH_SECONDS * OUT_RATE) {
      const pcm = new Int16Array(this._out);
      this.port.postMessage({ pcm: pcm.buffer, sampleRate: OUT_RATE }, [pcm.buffer]);
      if (this._firstChunkPending) {
        this._firstChunkPending = false;
        this._minSeconds = this._configuredMinSeconds;
      }
    }
    this._reset();
  }

  _reset(keepSamples = 0) {
    this._out = keepSamples > 0 ? this._out.slice(-Math.floor(keepSamples)) : [];
    this._levels = [];
    this._speechSamples = 0;
    this._silenceRun = 0;
    this._speechActive = false;
  }
}
registerProcessor('pcm-processor', PCMProcessor);
