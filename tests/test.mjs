import assert from "node:assert/strict";
import fs from "node:fs";
import { SAMPLE_RATE, VOICES, synthesizeAnimalese } from "../synth.js";
import { pickServer } from "../servers.js";
import { noteToVirtualPiano, parseMidi, BUILTIN_SONGS } from "../piano.js";

// 1. Manifest sanity check
const manifest = JSON.parse(fs.readFileSync(new URL("../plugin.json", import.meta.url), "utf8"));
assert.equal(manifest.id, "vox-menu");
assert.equal(manifest.entry, "main.js");
assert.equal(manifest.panel.hotkey, "F8");
assert.ok(manifest.capabilities.includes("game.join"));
assert.ok(manifest.capabilities.includes("mic.write"));
assert.ok(manifest.capabilities.includes("chat.read"));
assert.ok(manifest.capabilities.includes("input.inject"));
assert.ok(manifest.capabilities.includes("panels"));

// 2. Animalese synth produces non-silent PCM across all voices
for (const voice of Object.keys(VOICES)) {
  const pcm = synthesizeAnimalese("Hello world!", { voice, speed: 1.0, pitch: 0 });
  assert.ok(pcm instanceof Int16Array);
  assert.ok(pcm.length > SAMPLE_RATE * 0.2, `expected audio for ${voice}`);
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
  assert.ok(peak > 500, `expected audible peak for ${voice}, got ${peak}`);
}
assert.equal(synthesizeAnimalese("   ").length, 0);

// 3. Server selection modes
const servers = [
  { id: "cur", playing: 2, maxPlayers: 10, averagePing: 20 },
  { id: "full", playing: 10, maxPlayers: 10, averagePing: 10 },
  { id: "small", playing: 1, maxPlayers: 10, averagePing: 90 },
  { id: "fast", playing: 5, maxPlayers: 10, averagePing: 35 },
];
assert.equal(pickServer(servers, "cur", "smallest").id, "small");
assert.equal(pickServer(servers, "cur", "ping").id, "fast");
assert.notEqual(pickServer(servers, "cur", "random").id, "cur");
assert.notEqual(pickServer(servers, "cur", "random").id, "full");

// 4. Virtual Piano mapping and MIDI parser
assert.deepEqual(noteToVirtualPiano(36), { key: "1", shift: false });
assert.deepEqual(noteToVirtualPiano(37), { key: "1", shift: true });
assert.deepEqual(noteToVirtualPiano(60), { key: "t", shift: false });
assert.equal(noteToVirtualPiano(20), null);
assert.ok(BUILTIN_SONGS.length >= 2);

// Minimal valid Format 0 MIDI with one C4 note (480 ticks = 500 ms at 120 BPM)
const midi = new Uint8Array([
  0x4d, 0x54, 0x68, 0x64, 0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00, 0x01, 0x01, 0xe0,
  0x4d, 0x54, 0x72, 0x6b, 0x00, 0x00, 0x00, 0x0d,
  0x00, 0x90, 0x3c, 0x64,
  0x83, 0x60, 0x80, 0x3c, 0x00,
  0x00, 0xff, 0x2f, 0x00,
]);
const parsed = parseMidi(midi);
assert.equal(parsed.events.length, 2);
assert.equal(parsed.events[0].note, 60);
assert.equal(parsed.events[0].on, true);
assert.equal(parsed.events[0].timeMs, 0);
assert.equal(parsed.events[1].on, false);
assert.equal(parsed.events[1].timeMs, 500);

console.log("All Vox Menu plugin tests passed!");
