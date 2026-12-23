// Rejoin and server hop helpers using Nightcap's game.join and roblox.games.servers.

export async function rejoinCurrent({ game }) {
  const state = await game.state();
  if (!state || !state.placeId) {
    return { ok: false, message: "Not in a game" };
  }
  const target = { placeId: state.placeId };
  if (state.jobId) target.jobId = state.jobId;
  await game.join(target);
  return { ok: true, message: "Rejoining server..." };
}

export function pickServer(servers, currentJobId, mode) {
  const candidates = servers.filter(
    (s) => s.id && s.id !== currentJobId && s.playing < s.maxPlayers
  );
  if (candidates.length === 0) return null;
  if (mode === "smallest") {
    candidates.sort((a, b) => a.playing - b.playing);
    return candidates[0];
  }
  if (mode === "ping") {
    candidates.sort((a, b) => (a.averagePing ?? 9999) - (b.averagePing ?? 9999));
    return candidates[0];
  }
  const index = Math.floor(Math.random() * candidates.length);
  return candidates[index];
}

export async function serverHop({ game, roblox }, mode = "random") {
  const state = await game.state();
  if (!state || !state.placeId) {
    return { ok: false, message: "Not in a game" };
  }
  const page = await roblox.games.servers(state.placeId);
  const chosen = pickServer(page.servers ?? [], state.jobId, mode);
  if (!chosen) {
    return { ok: false, message: "No open server found" };
  }
  await game.join({ placeId: state.placeId, jobId: chosen.id });
  return {
    ok: true,
    message: `Hopping (${chosen.playing}/${chosen.maxPlayers}, ${chosen.averagePing ?? "?"} ms)`,
  };
}
