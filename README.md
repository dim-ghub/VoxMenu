<p align="center">
  <img src="assets/vox-menu.svg" width="140" alt="Vox Menu Logo">
</p>

<h1 align="center">Vox Menu</h1>

A [Nightcap](https://github.com/CoderDayton/nightcap) plugin for Roblox on Linux.
No `LD_PRELOAD`, no Vulkan/OpenXR layers, no desktop launcher patches — just a sandboxed JavaScript plugin.

## Features

* **TTS in voice chat:** built-in Animalese formant synthesizer (8 voices, speed/pitch/volume controls) that speaks sent chat messages into voice chat via `chat.read` and `mic.write`. Supports **Intercept Chat** so messages are spoken without appearing in Roblox chat.
* **Interactive in-game menu:** press **F8** to open the docked right-hand panel (`panel.define`).
* **Stats HUD:** toggleable FPS, ping, and server location HUD (`panel.hud`).
* **Rejoin & Server Hop:** rejoin the current server or hop to a random, smallest, or lowest-ping server (`game.join` + `roblox.games.servers`), plus FPS cap control (`config.write`).
* **Autoclicker:** left/right/middle button, single/double/hold, configurable CPS and jitter (`input.inject`).
* **MIDI Piano player:** pure-JS `.mid` parser with Virtual Piano (61-key) and MIDI Connect output (`input.inject`). Drop `.mid` files into `~/.local/share/mocktail/plugins/storage/vox-menu/songs/`.

## Install

```bash
make install
```

Or package a `.zip` with `make zip` and import it from **Nightcap Settings → Plugins → Import a plugin**.

Then open **Nightcap Settings → Plugins**, enable **Vox Menu**, and approve its permissions.

## Uninstall

```bash
make uninstall
```

## Development & Tests

```bash
make test
```

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
