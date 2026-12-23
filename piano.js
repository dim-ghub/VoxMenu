// Pure-JS Standard MIDI File (.mid) parser and Roblox Virtual Piano / MIDI Connect player.

// 61-key Roblox Virtual Piano layout: C2 (36) through C7 (96).
const VP_CHARS =
  "1!2@34$5%6^78*9(0" +
  "qQwWeErtTyYuUiIoOpP" +
  "aAsSdDfFgGhHjJkKlL" +
  "zZxXcCvVbBnNm";

const SHIFT_MAP = {
  "!": "1", "@": "2", "$": "4", "%": "5", "^": "6", "*": "8", "(": "9",
};

const MIDI_CONNECT_DIGITS = [
  "Keypad 0", "Keypad 1", "Keypad 2", "Keypad 3",
  "Keypad 4", "Keypad 5", "Keypad 6", "Keypad 7",
  "Keypad 8", "Keypad 9", "Keypad -", "Keypad +",
];

export function noteToVirtualPiano(midiNote) {
  const index = midiNote - 36;
  if (index < 0 || index >= VP_CHARS.length) return null;
  const ch = VP_CHARS[index];
  if (SHIFT_MAP[ch]) return { key: SHIFT_MAP[ch], shift: true };
  if (ch >= "A" && ch <= "Z") return { key: ch.toLowerCase(), shift: true };
  return { key: ch, shift: false };
}

// Parse a Standard MIDI File (Format 0 or 1) into sorted note events in ms.
export function parseMidi(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 14) {
    throw new Error("not a MIDI file");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (off) =>
    String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
  if (tag(0) !== "MThd") throw new Error("missing MThd header");
  const headerLen = view.getUint32(4);
  const trackCount = view.getUint16(10);
  const division = view.getUint16(12);
  if (division & 0x8000) throw new Error("SMPTE time division not supported");

  const rawEvents = [];
  const tempos = [{ tick: 0, usPerBeat: 500000 }];
  let offset = 8 + headerLen;

  for (let t = 0; t < trackCount && offset + 8 <= bytes.length; t++) {
    if (tag(offset) !== "MTrk") break;
    const trackLen = view.getUint32(offset + 4);
    offset += 8;
    const end = Math.min(bytes.length, offset + trackLen);
    let pos = offset;
    let tick = 0;
    let runningStatus = 0;

    const readVar = () => {
      let val = 0;
      while (pos < end) {
        const b = bytes[pos++];
        val = (val << 7) | (b & 0x7f);
        if ((b & 0x80) === 0) break;
      }
      return val;
    };

    while (pos < end) {
      tick += readVar();
      if (pos >= end) break;
      let status = bytes[pos];
      if (status < 0x80) {
        status = runningStatus;
      } else {
        pos++;
        if (status < 0xf0) runningStatus = status;
      }
      if (status === 0xff) {
        const metaType = bytes[pos++];
        const len = readVar();
        if (metaType === 0x51 && len === 3 && pos + 3 <= end) {
          const us = (bytes[pos] << 16) | (bytes[pos + 1] << 8) | bytes[pos + 2];
          tempos.push({ tick, usPerBeat: us });
        }
        pos += len;
      } else if (status === 0xf0 || status === 0xf7) {
        pos += readVar();
      } else {
        const type = status & 0xf0;
        const channel = status & 0x0f;
        const d1 = bytes[pos++] ?? 0;
        const d2 = (type === 0xc0 || type === 0xd0) ? 0 : (bytes[pos++] ?? 0);
        if (channel !== 9) {
          if (type === 0x90 && d2 > 0) {
            rawEvents.push({ tick, on: true, note: d1, velocity: d2 });
          } else if (type === 0x80 || (type === 0x90 && d2 === 0)) {
            rawEvents.push({ tick, on: false, note: d1, velocity: 0 });
          }
        }
      }
    }
    offset = end;
  }

  tempos.sort((a, b) => a.tick - b.tick);
  rawEvents.sort((a, b) => a.tick - b.tick);

  function tickToMs(targetTick) {
    let ms = 0;
    let prevTick = 0;
    let usPerBeat = 500000;
    for (const seg of tempos) {
      if (seg.tick >= targetTick) break;
      ms += ((seg.tick - prevTick) * usPerBeat) / (division * 1000);
      prevTick = seg.tick;
      usPerBeat = seg.usPerBeat;
    }
    ms += ((targetTick - prevTick) * usPerBeat) / (division * 1000);
    return ms;
  }

  const events = rawEvents.map((e) => ({
    timeMs: tickToMs(e.tick),
    on: e.on,
    note: e.note,
    velocity: e.velocity,
  }));
  const durationMs = events.length ? events[events.length - 1].timeMs : 0;
  return { events, durationMs };
}

// Built-in demo songs so Piano works immediately before adding .mid files.
export const BUILTIN_SONGS = [
  {
    id: "builtin:twinkle",
    name: "Twinkle Star (Demo)",
    events: [
      60, 60, 67, 67, 69, 69, 67, -1,
      65, 65, 64, 64, 62, 62, 60, -1,
    ].flatMap((note, idx) =>
      note < 0 ? [] : [
        { timeMs: idx * 320, on: true, note, velocity: 96 },
        { timeMs: idx * 320 + 260, on: false, note, velocity: 0 },
      ]
    ),
  },
  {
    id: "builtin:scale",
    name: "C Major Scale (Demo)",
    events: [60, 62, 64, 65, 67, 69, 71, 72].flatMap((note, idx) => [
      { timeMs: idx * 240, on: true, note, velocity: 100 },
      { timeMs: idx * 240 + 200, on: false, note, velocity: 0 },
    ]),
  },
];

export function createPianoPlayer(input) {
  let song = BUILTIN_SONGS[0];
  let playing = false;
  let index = 0;
  let startedAt = 0;
  let pausedAtMs = 0;
  let timer = null;
  let settings = {
    output: "keys", // "keys" | "midiconnect"
    transpose: 0,
    speed: 1.0,
  };

  async function tap(key, mods = {}) {
    await input.key(key, true, mods);
    await input.key(key, false, mods);
  }

  async function sendMidiConnect(type, value) {
    const t = Math.max(0, Math.min(143, type));
    const v = Math.max(0, Math.min(143, value));
    await tap("Keypad *");
    await tap(MIDI_CONNECT_DIGITS[Math.floor(t / 12)]);
    await tap(MIDI_CONNECT_DIGITS[t % 12]);
    await tap(MIDI_CONNECT_DIGITS[Math.floor(v / 12)]);
    await tap(MIDI_CONNECT_DIGITS[v % 12]);
  }

  async function playEvent(ev) {
    const note = ev.note + Math.round(settings.transpose);
    if (settings.output === "midiconnect") {
      if (note >= 0 && note <= 127) {
        await sendMidiConnect(note, ev.on ? Math.max(1, ev.velocity) : 0);
      }
      return;
    }
    const stroke = noteToVirtualPiano(note);
    if (!stroke) return;
    if (ev.on) {
      await input.key(stroke.key, true, stroke.shift ? { shift: true } : {});
    } else {
      await input.key(stroke.key, false);
    }
  }

  function schedule() {
    if (!playing) return;
    if (index >= song.events.length) {
      stop();
      return;
    }
    const elapsedMs = (Date.now() - startedAt) * settings.speed;
    while (index < song.events.length && song.events[index].timeMs <= elapsedMs) {
      const ev = song.events[index++];
      playEvent(ev).catch((e) => console.error("piano:", e));
    }
    if (index >= song.events.length) {
      stop();
      return;
    }
    const waitMs = Math.max(
      10,
      Math.round((song.events[index].timeMs - elapsedMs) / settings.speed)
    );
    timer = setTimeout(schedule, Math.min(waitMs, 250));
  }

  function play() {
    if (playing) return;
    playing = true;
    startedAt = Date.now() - pausedAtMs / settings.speed;
    schedule();
  }

  function pause() {
    if (!playing) return;
    pausedAtMs = (Date.now() - startedAt) * settings.speed;
    playing = false;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function stop() {
    playing = false;
    index = 0;
    pausedAtMs = 0;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function loadSong(nextSong) {
    stop();
    song = nextSong;
  }

  function configure(next) {
    settings = { ...settings, ...next };
  }

  return {
    play,
    pause,
    stop,
    toggle: () => (playing ? pause() : play()),
    loadSong,
    configure,
    isPlaying: () => playing,
    currentSong: () => song,
  };
}
