import {
  chat,
  config,
  data,
  game,
  input,
  mic,
  panel,
  prefs,
  roblox,
  server,
  session,
  storage,
} from "nightcap:plugin";
import { SAMPLE_RATE, VOICES, synthesizeAnimalese } from "./synth.js";
import { rejoinCurrent, serverHop } from "./servers.js";
import { createClicker } from "./clicker.js";
import { BUILTIN_SONGS, createPianoPlayer, parseMidi } from "./piano.js";

const DEFAULT_STATE = {
  tab: "tts",
  ttsEnabled: prefs.get("tts_enabled"),
  ttsVoice: prefs.get("tts_voice"),
  ttsSpeed: 1.0,
  ttsPitch: 0,
  ttsVolume: 0.9,
  interceptChat: prefs.get("intercept_chat"),
  skipCommands: true,
  sayDraft: "",
  hudEnabled: prefs.get("hud_enabled"),
  hudAnchor: prefs.get("hud_anchor"),
  hudShowFps: true,
  hudShowPing: true,
  hudShowLocation: true,
  hopMode: "random",
  fpsCap: "unlimited",
  clickButton: "left",
  clickType: "single",
  clickCps: 10,
  clickJitter: 0,
  pianoOutput: "keys",
  pianoTranspose: 0,
  pianoSpeed: 1.0,
  pianoSongId: BUILTIN_SONGS[0].id,
};

let state = { ...DEFAULT_STATE };
let gameState = { phase: "browsing" };
let serverInfo = null;
let statusMessage = "Ready";
let menuHandle = null;
let hudHandle = null;
let menuOpen = false;
let songs = [...BUILTIN_SONGS];

const clicker = createClicker(input);
const piano = createPianoPlayer(input);

async function saveState() {
  try {
    await data.set("state", state);
  } catch (err) {
    console.warn("saveState:", err);
  }
}

async function speakText(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return;
  if (state.skipCommands && trimmed.startsWith("/")) return;
  const pcm = synthesizeAnimalese(trimmed, {
    voice: state.ttsVoice,
    speed: state.ttsSpeed,
    pitch: state.ttsPitch,
  });
  if (pcm.length === 0) return;
  // Stream in <= 128 KiB chunks so long messages stay well under mic.write limits.
  const chunkSamples = 32768;
  for (let offset = 0; offset < pcm.length; offset += chunkSamples) {
    const slice = pcm.subarray(offset, Math.min(pcm.length, offset + chunkSamples));
    await mic.write(slice, {
      sampleRate: SAMPLE_RATE,
      channels: 1,
      format: "s16",
      gain: state.ttsVolume,
    });
  }
}

async function loadStorageSongs() {
  songs = [...BUILTIN_SONGS];
  try {
    const files = await storage.list("songs");
    if (!Array.isArray(files)) return;
    for (const entry of files) {
      const name = typeof entry === "string" ? entry : entry?.name;
      if (!name || !/\.midi?$/i.test(name)) continue;
      songs.push({
        id: `storage:${name}`,
        name: name.replace(/\.midi?$/i, ""),
        path: `songs/${name}`,
      });
    }
  } catch {
    // No songs folder in storage yet.
  }
}

async function selectSongById(songId) {
  const entry = songs.find((s) => s.id === songId) ?? BUILTIN_SONGS[0];
  state.pianoSongId = entry.id;
  if (entry.events) {
    piano.loadSong(entry);
    statusMessage = `Loaded ${entry.name}`;
    return;
  }
  try {
    const bytes = await storage.bytes(entry.path);
    if (!bytes) {
      statusMessage = "Song file missing";
      return;
    }
    const parsed = parseMidi(bytes);
    piano.loadSong({ id: entry.id, name: entry.name, events: parsed.events });
    statusMessage = `Loaded ${entry.name} (${parsed.events.length} events)`;
  } catch (err) {
    statusMessage = `MIDI error: ${err.message}`;
  }
}

function tabButton(id, label) {
  return {
    type: "button",
    id: `tab-${id}`,
    label,
    variant: state.tab === id ? "primary" : "normal",
  };
}

function buildTabBody() {
  if (state.tab === "tts") {
    return [
      { type: "toggle", id: "tts-enabled", label: "Voice-chat TTS", value: state.ttsEnabled },
      { type: "toggle", id: "tts-intercept", label: "Intercept chat", value: state.interceptChat },
      { type: "toggle", id: "tts-skip-cmd", label: "Skip /commands", value: state.skipCommands },
      {
        type: "choice",
        id: "tts-voice",
        label: "Voice",
        value: state.ttsVoice,
        options: Object.entries(VOICES).map(([value, v]) => ({ value, label: v.label })),
      },
      { type: "slider", id: "tts-speed", label: "Speed", min: 0.5, max: 2.0, step: 0.1, value: state.ttsSpeed },
      { type: "slider", id: "tts-pitch", label: "Pitch", min: -12, max: 12, step: 1, value: state.ttsPitch },
      { type: "slider", id: "tts-vol", label: "Volume", min: 0, max: 1.5, step: 0.05, value: state.ttsVolume },
      { type: "input", id: "tts-say", label: "Test phrase", value: state.sayDraft, maxLength: 160 },
      {
        type: "row",
        gap: "s",
        children: [
          { type: "button", id: "tts-speak", label: "Speak", variant: "primary" },
          { type: "button", id: "tts-stop", label: "Stop", variant: "danger" },
        ],
      },
    ];
  }
  if (state.tab === "game") {
    return [
      { type: "value", label: "Phase", value: gameState.phase ?? "browsing" },
      { type: "value", label: "Place", value: gameState.placeId ? String(gameState.placeId) : "-" },
      { type: "value", label: "Location", value: serverInfo?.location ?? "-" },
      {
        type: "value",
        label: "Ping / FPS",
        value: `${serverInfo?.ping != null ? `${Math.round(serverInfo.ping)} ms` : "-"} / ${serverInfo?.fps != null ? Math.round(serverInfo.fps) : "-"}`,
      },
      { type: "divider" },
      {
        type: "choice",
        id: "game-hop-mode",
        label: "Hop mode",
        value: state.hopMode,
        options: [
          { value: "random", label: "Random" },
          { value: "smallest", label: "Smallest" },
          { value: "ping", label: "Lowest ping" },
        ],
      },
      {
        type: "row",
        gap: "s",
        children: [
          { type: "button", id: "game-rejoin", label: "Rejoin", variant: "primary" },
          { type: "button", id: "game-hop", label: "Server Hop" },
        ],
      },
      {
        type: "choice",
        id: "game-fps",
        label: "FPS cap",
        value: state.fpsCap,
        options: [
          { value: "unlimited", label: "Unlimited" },
          { value: "60", label: "60" },
          { value: "120", label: "120" },
          { value: "144", label: "144" },
          { value: "240", label: "240" },
        ],
      },
    ];
  }
  if (state.tab === "hud") {
    return [
      { type: "toggle", id: "hud-enabled", label: "Show HUD overlay", value: state.hudEnabled },
      {
        type: "choice",
        id: "hud-anchor",
        label: "Corner",
        value: state.hudAnchor,
        options: [
          { value: "top-left", label: "Top left" },
          { value: "top-right", label: "Top right" },
          { value: "bottom-left", label: "Bottom left" },
          { value: "bottom-right", label: "Bottom right" },
        ],
      },
      { type: "toggle", id: "hud-fps", label: "Show FPS", value: state.hudShowFps },
      { type: "toggle", id: "hud-ping", label: "Show Ping", value: state.hudShowPing },
      { type: "toggle", id: "hud-loc", label: "Show Location", value: state.hudShowLocation },
    ];
  }
  if (state.tab === "click") {
    return [
      {
        type: "choice",
        id: "click-btn",
        label: "Button",
        value: state.clickButton,
        options: [
          { value: "left", label: "Left" },
          { value: "right", label: "Right" },
          { value: "middle", label: "Middle" },
        ],
      },
      {
        type: "choice",
        id: "click-type",
        label: "Mode",
        value: state.clickType,
        options: [
          { value: "single", label: "Single" },
          { value: "double", label: "Double" },
          { value: "hold", label: "Hold" },
        ],
      },
      { type: "slider", id: "click-cps", label: "CPS", min: 1, max: 50, step: 1, value: state.clickCps },
      { type: "slider", id: "click-jitter", label: "Jitter %", min: 0, max: 50, step: 5, value: state.clickJitter },
      {
        type: "button",
        id: "click-toggle",
        label: clicker.isRunning() ? "Stop Autoclicker" : "Start Autoclicker",
        variant: clicker.isRunning() ? "danger" : "primary",
      },
    ];
  }
  // Piano tab
  return [
    {
      type: "list",
      id: "piano-song",
      selectable: true,
      value: state.pianoSongId,
      items: songs.slice(0, 12).map((s) => ({
        id: s.id,
        text: s.name,
        detail: s.path ? ".mid" : "demo",
      })),
    },
    {
      type: "choice",
      id: "piano-output",
      label: "Output",
      value: state.pianoOutput,
      options: [
        { value: "keys", label: "Virtual Piano" },
        { value: "midiconnect", label: "MIDI Connect" },
      ],
    },
    { type: "slider", id: "piano-transpose", label: "Transpose", min: -12, max: 12, step: 1, value: state.pianoTranspose },
    { type: "slider", id: "piano-speed", label: "Speed", min: 0.5, max: 2.0, step: 0.1, value: state.pianoSpeed },
    {
      type: "row",
      gap: "s",
      children: [
        {
          type: "button",
          id: "piano-play",
          label: piano.isPlaying() ? "Pause" : "Play",
          variant: "primary",
        },
        { type: "button", id: "piano-stop", label: "Stop", variant: "danger" },
      ],
    },
  ];
}

function buildMenuSpec() {
  return {
    opacity: 0.94,
    body: {
      type: "column",
      gap: "s",
      children: [
        {
          type: "row",
          gap: "s",
          children: [
            tabButton("tts", "TTS"),
            tabButton("game", "Game"),
            tabButton("hud", "HUD"),
            tabButton("click", "Click"),
            tabButton("piano", "Piano"),
          ],
        },
        { type: "divider" },
        ...buildTabBody(),
        { type: "divider" },
        { type: "text", id: "status", text: statusMessage, style: { size: 12 } },
      ],
    },
  };
}

async function refreshMenu() {
  if (!menuHandle) return;
  try {
    await menuHandle.update(buildMenuSpec());
  } catch (err) {
    console.warn("refreshMenu:", err);
  }
}

async function refreshHud() {
  if (!state.hudEnabled) {
    if (hudHandle) {
      await hudHandle.close().catch(() => {});
      hudHandle = null;
    }
    return;
  }
  const rows = [];
  if (state.hudShowFps) {
    rows.push({
      type: "value",
      id: "fps",
      label: "FPS",
      value: serverInfo?.fps != null ? String(Math.round(serverInfo.fps)) : "--",
    });
  }
  if (state.hudShowPing) {
    rows.push({
      type: "value",
      id: "ping",
      label: "Ping",
      value: serverInfo?.ping != null ? `${Math.round(serverInfo.ping)} ms` : "--",
    });
  }
  if (state.hudShowLocation) {
    rows.push({
      type: "value",
      id: "loc",
      label: "Server",
      value: serverInfo?.location ?? (gameState.phase === "playing" ? "..." : "Menu"),
    });
  }
  if (rows.length === 0) {
    rows.push({ type: "text", text: "Vox Menu (F8)" });
  }
  const spec = {
    anchor: state.hudAnchor,
    titleBar: false,
    opacity: 0.85,
    body: { type: "column", gap: "s", children: rows },
  };
  try {
    if (!hudHandle) {
      hudHandle = await panel.hud(spec);
    } else {
      await hudHandle.update(spec);
    }
  } catch (err) {
    console.warn("refreshHud:", err);
  }
}

async function handleAction(action) {
  const { id, value, item, submit } = action;
  if (id.startsWith("tab-")) {
    state.tab = id.slice(4);
    await refreshMenu();
    return;
  }
  switch (id) {
    case "tts-enabled":
      state.ttsEnabled = Boolean(value);
      statusMessage = state.ttsEnabled ? "TTS enabled" : "TTS muted";
      break;
    case "tts-intercept":
      state.interceptChat = Boolean(value);
      await chat.setIntercept(state.interceptChat).catch(() => {});
      statusMessage = state.interceptChat ? "Intercepting chat" : "Normal chat";
      break;
    case "tts-skip-cmd":
      state.skipCommands = Boolean(value);
      break;
    case "tts-voice":
      state.ttsVoice = String(value);
      break;
    case "tts-speed":
      state.ttsSpeed = Number(value);
      break;
    case "tts-pitch":
      state.ttsPitch = Number(value);
      break;
    case "tts-vol":
      state.ttsVolume = Number(value);
      break;
    case "tts-say":
      state.sayDraft = String(value ?? "");
      if (submit && state.sayDraft.trim()) {
        statusMessage = "Speaking...";
        await speakText(state.sayDraft);
      }
      break;
    case "tts-speak":
      if (state.sayDraft.trim()) {
        statusMessage = "Speaking...";
        await speakText(state.sayDraft);
      } else {
        await speakText("Hello from Vox Menu!");
      }
      break;
    case "tts-stop":
      await mic.clear();
      statusMessage = "Stopped speaking";
      break;
    case "game-hop-mode":
      state.hopMode = String(value);
      break;
    case "game-rejoin": {
      const res = await rejoinCurrent({ game });
      statusMessage = res.message;
      break;
    }
    case "game-hop": {
      statusMessage = "Finding server...";
      await refreshMenu();
      const res = await serverHop({ game, roblox }, state.hopMode);
      statusMessage = res.message;
      break;
    }
    case "game-fps":
      state.fpsCap = String(value);
      await config.set("performance.frame_rate_limit", state.fpsCap).catch((e) => {
        statusMessage = `FPS cap failed: ${e.message}`;
      });
      break;
    case "hud-enabled":
      state.hudEnabled = Boolean(value);
      await refreshHud();
      break;
    case "hud-anchor":
      state.hudAnchor = String(value);
      await refreshHud();
      break;
    case "hud-fps":
      state.hudShowFps = Boolean(value);
      await refreshHud();
      break;
    case "hud-ping":
      state.hudShowPing = Boolean(value);
      await refreshHud();
      break;
    case "hud-loc":
      state.hudShowLocation = Boolean(value);
      await refreshHud();
      break;
    case "click-btn":
      state.clickButton = String(value);
      clicker.configure({ button: state.clickButton });
      break;
    case "click-type":
      state.clickType = String(value);
      clicker.configure({ type: state.clickType });
      break;
    case "click-cps":
      state.clickCps = Number(value);
      clicker.configure({ cps: state.clickCps });
      break;
    case "click-jitter":
      state.clickJitter = Number(value);
      clicker.configure({ jitter: state.clickJitter });
      break;
    case "click-toggle":
      clicker.configure({
        button: state.clickButton,
        type: state.clickType,
        cps: state.clickCps,
        jitter: state.clickJitter,
      });
      clicker.toggle();
      statusMessage = clicker.isRunning() ? "Autoclicker running" : "Autoclicker stopped";
      break;
    case "piano-song":
      await selectSongById(item);
      break;
    case "piano-output":
      state.pianoOutput = String(value);
      piano.configure({ output: state.pianoOutput });
      break;
    case "piano-transpose":
      state.pianoTranspose = Number(value);
      piano.configure({ transpose: state.pianoTranspose });
      break;
    case "piano-speed":
      state.pianoSpeed = Number(value);
      piano.configure({ speed: state.pianoSpeed });
      break;
    case "piano-play":
      piano.configure({
        output: state.pianoOutput,
        transpose: state.pianoTranspose,
        speed: state.pianoSpeed,
      });
      piano.toggle();
      statusMessage = piano.isPlaying() ? `Playing ${piano.currentSong().name}` : "Piano paused";
      break;
    case "piano-stop":
      piano.stop();
      statusMessage = "Piano stopped";
      break;
  }
  await saveState();
  await refreshMenu();
}

async function init() {
  const saved = await data.get("state").catch(() => null);
  if (saved && typeof saved === "object") {
    state = { ...state, ...saved };
  }
  clicker.configure({
    button: state.clickButton,
    type: state.clickType,
    cps: state.clickCps,
    jitter: state.clickJitter,
  });
  piano.configure({
    output: state.pianoOutput,
    transpose: state.pianoTranspose,
    speed: state.pianoSpeed,
  });
  await loadStorageSongs();
  await selectSongById(state.pianoSongId);
  await chat.setIntercept(state.interceptChat).catch(() => {});

  gameState = (await game.state().catch(() => null)) ?? gameState;
  game.on("phase", (next) => {
    gameState = next ?? { phase: "browsing" };
    if (menuOpen && state.tab === "game") refreshMenu();
    refreshHud();
  });

  server.on("info", (info) => {
    serverInfo = info;
    refreshHud();
    if (menuOpen && state.tab === "game") refreshMenu();
  });

  chat.on("sent", ({ text }) => {
    if (!state.ttsEnabled) return;
    speakText(text).catch((err) => console.error("tts:", err));
  });

  prefs.on("change", ({ key, value }) => {
    if (key === "tts_enabled") state.ttsEnabled = Boolean(value);
    if (key === "tts_voice") state.ttsVoice = String(value);
    if (key === "intercept_chat") {
      state.interceptChat = Boolean(value);
      chat.setIntercept(state.interceptChat).catch(() => {});
    }
    if (key === "hud_enabled") state.hudEnabled = Boolean(value);
    if (key === "hud_anchor") state.hudAnchor = String(value);
    refreshHud();
    if (menuOpen) refreshMenu();
  });

  menuHandle = await panel.define(buildMenuSpec());
  menuHandle.on("open", () => {
    menuOpen = true;
    clicker.stop();
    refreshMenu();
  });
  menuHandle.on("close", () => {
    menuOpen = false;
  });
  menuHandle.on("action", (action) => {
    handleAction(action).catch((err) => console.error("action:", err));
  });

  session.on("ready", () => {
    refreshHud();
  });

  session.on("stop", async () => {
    clicker.stop();
    piano.stop();
    await mic.clear().catch(() => {});
    await saveState();
  });

  console.log("Vox Menu plugin ready (press F8 to open)");
}

init().catch((err) => console.error("Vox Menu init failed:", err));
