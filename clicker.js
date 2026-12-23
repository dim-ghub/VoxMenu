// Autoclicker powered by Nightcap's input.inject API.

export function createClicker(input) {
  let running = false;
  let timer = null;
  let count = 0;
  let settings = {
    button: "left",
    cps: 10,
    type: "single", // "single" | "double" | "hold"
    jitter: 0,      // 0..50 (%)
  };

  async function doClick() {
    if (!running) return;
    const btn = settings.button;
    try {
      if (settings.type === "hold") {
        // Hold mode holds the button down while running.
        return;
      }
      await input.mouseButton(btn, true);
      await input.mouseButton(btn, false);
      count++;
      if (settings.type === "double" && running) {
        await input.mouseButton(btn, true);
        await input.mouseButton(btn, false);
        count++;
      }
    } catch (err) {
      console.error("clicker:", err);
      stop();
      return;
    }
    scheduleNext();
  }

  function scheduleNext() {
    if (!running || settings.type === "hold") return;
    const baseMs = 1000 / Math.max(1, Math.min(60, settings.cps));
    const jitterFrac = (Math.max(0, Math.min(50, settings.jitter)) / 100) * (Math.random() * 2 - 1);
    const delay = Math.max(16, Math.round(baseMs * (1 + jitterFrac)));
    timer = setTimeout(doClick, delay);
  }

  function start() {
    if (running) return;
    running = true;
    count = 0;
    if (settings.type === "hold") {
      input.mouseButton(settings.button, true).catch((e) => console.error("clicker:", e));
      return;
    }
    scheduleNext();
  }

  function stop() {
    if (!running) return;
    running = false;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (settings.type === "hold") {
      input.mouseButton(settings.button, false).catch(() => {});
    }
  }

  function configure(next) {
    const wasHold = running && settings.type === "hold";
    settings = { ...settings, ...next };
    if (wasHold && settings.type !== "hold") {
      stop();
    }
  }

  return {
    start,
    stop,
    toggle: () => (running ? stop() : start()),
    configure,
    isRunning: () => running,
    clicks: () => count,
    settings: () => ({ ...settings }),
  };
}
