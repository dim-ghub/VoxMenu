// Pure-JS Animalese formant synthesizer producing 24 kHz mono Int16Array PCM
// for Nightcap's mic.write API.

export const SAMPLE_RATE = 24000;

export const VOICES = {
  normal:   { label: "Normal",   f0: 430, scale: 1.48, rate: 15.0, jitter: 0.06 },
  peppy:    { label: "Peppy",    f0: 540, scale: 1.58, rate: 17.5, jitter: 0.05 },
  sisterly: { label: "Sisterly", f0: 300, scale: 1.30, rate: 14.5, jitter: 0.10 },
  snooty:   { label: "Snooty",   f0: 390, scale: 1.40, rate: 13.5, jitter: 0.08 },
  jock:     { label: "Jock",     f0: 235, scale: 1.22, rate: 16.5, jitter: 0.06 },
  lazy:     { label: "Lazy",     f0: 205, scale: 1.18, rate: 11.5, jitter: 0.07 },
  smug:     { label: "Smug",     f0: 215, scale: 1.22, rate: 13.5, jitter: 0.06 },
  cranky:   { label: "Cranky",   f0: 105, scale: 1.08, rate: 12.0, jitter: 0.09 },
};

const VOWEL_FORMANTS = {
  a: [750, 1150, 2450],
  e: [500, 1900, 2550],
  i: [300, 2250, 2900],
  o: [500, 920, 2400],
  u: [330, 900, 2250],
  y: [360, 2100, 2750],
};

const FRICATIVES = new Set(["s", "z", "f", "v", "h", "x"]);
const STOPS = new Set(["b", "p", "d", "t", "g", "k", "c", "q"]);

// Simple 2-pole resonant bandpass filter for formant shaping.
function makeResonator(freq, bw) {
  const f = Math.min(freq, SAMPLE_RATE * 0.45);
  const r = Math.exp((-Math.PI * bw) / SAMPLE_RATE);
  const a1 = -2 * r * Math.cos((2 * Math.PI * f) / SAMPLE_RATE);
  const a2 = r * r;
  const gain = 1 - r;
  let y1 = 0;
  let y2 = 0;
  return (x) => {
    const y = gain * x - a1 * y1 - a2 * y2;
    y2 = y1;
    y1 = y;
    return y;
  };
}

function hashSeed(text) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 1;
}

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 0x100000000) * 2 - 1;
  };
}

// Synthesizes `text` into 24 kHz mono signed 16-bit PCM.
export function synthesizeAnimalese(text, opts = {}) {
  const clean = String(text ?? "").trim();
  if (!clean) return new Int16Array(0);

  const voice = VOICES[opts.voice] ?? VOICES.normal;
  const speed = Math.max(0.5, Math.min(2.0, Number(opts.speed) || 1.0));
  const pitchShift = Math.max(-12, Math.min(12, Number(opts.pitch) || 0));
  const pitchMul = Math.pow(2, pitchShift / 12);
  const isQuestion = clean.endsWith("?");
  const isExclaim = clean.endsWith("!");

  const letters = [];
  const lower = clean.toLowerCase();
  for (let i = 0; i < lower.length && letters.length < 180; i++) {
    const ch = lower[i];
    if (ch >= "a" && ch <= "z") {
      letters.push(ch);
    } else if (ch === " " || ch === "," || ch === "." || ch === "!" || ch === "?") {
      if (letters.length > 0 && letters[letters.length - 1] !== " ") {
        letters.push(" ");
      }
    }
  }
  if (letters.length === 0) return new Int16Array(0);

  const rng = makeRng(hashSeed(clean));
  const baseMs = 1000 / (voice.rate * speed);
  const chunks = [];
  let totalSamples = 0;

  for (let idx = 0; idx < letters.length; idx++) {
    const ch = letters[idx];
    if (ch === " ") {
      const pause = Math.round((SAMPLE_RATE * baseMs * 0.45) / 1000);
      chunks.push(new Float32Array(pause));
      totalSamples += pause;
      continue;
    }

    const durMs = VOWEL_FORMANTS[ch] ? baseMs * 1.15 : baseMs * 0.85;
    const len = Math.max(120, Math.round((SAMPLE_RATE * durMs) / 1000));
    const buf = new Float32Array(len);

    // Pick nearest vowel formants (consonants borrow from the next vowel).
    let formants = VOWEL_FORMANTS[ch];
    if (!formants) {
      const next = letters[idx + 1];
      formants = VOWEL_FORMANTS[next] ?? VOWEL_FORMANTS.a;
    }

    const progress = idx / Math.max(1, letters.length - 1);
    let contour = 1.0 + (rng() * 0.5) * voice.jitter;
    if (isQuestion && progress > 0.7) contour *= 1.0 + (progress - 0.7) * 0.65;
    if (isExclaim && progress > 0.75) contour *= 1.12;
    const f0 = voice.f0 * pitchMul * contour;

    const r1 = makeResonator(formants[0] * voice.scale, 90);
    const r2 = makeResonator(formants[1] * voice.scale, 130);
    const r3 = makeResonator(formants[2] * voice.scale, 180);
    const fric = FRICATIVES.has(ch);
    const stop = STOPS.has(ch);

    let phase = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      // Smooth attack/release envelope.
      const env =
        t < 0.12 ? t / 0.12 :
        t > 0.82 ? (1 - t) / 0.18 : 1.0;

      // Slight pitch glide across each syllable for the classic Animalese chirp.
      const instF0 = f0 * (1.0 + 0.06 * Math.sin(Math.PI * t));
      phase += instF0 / SAMPLE_RATE;
      if (phase >= 1) phase -= 1;

      // Glottal sawtooth-ish pulse + optional consonant noise.
      const glottal = (2 * phase - 1) * 0.6 + Math.sin(2 * Math.PI * phase) * 0.4;
      const noise = rng();
      let src = glottal;
      if (fric) src = glottal * 0.35 + noise * 0.55;
      else if (stop && t < 0.22) src = noise * 0.45;

      const shaped = r1(src) * 0.55 + r2(src) * 0.32 + r3(src) * 0.18;
      buf[i] = Math.max(-1, Math.min(1, shaped * env * 1.8));
    }
    chunks.push(buf);
    totalSamples += len;
  }

  const pcm = new Int16Array(totalSamples);
  let offset = 0;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const v = Math.max(-1, Math.min(1, chunk[i]));
      pcm[offset++] = Math.round(v * 32767);
    }
  }
  return pcm;
}
