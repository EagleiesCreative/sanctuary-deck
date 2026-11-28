// ---------------------------------------------------------------- outputs

// Makes the screens and NDI sources match the outputs list (Preferences ▸ Displays): each display
// output that is on gets its window on its display, each NDI output that is on gets a sender. The
// toolbar has a small on/off toggle per output; everything else about an output is set in Preferences.
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { frameRateOf, isNetwork, loadOutputs, networkLabel, OUTPUTS_EVENT, OUTPUTS_STORAGE, prettyDisplay, saveOutputs, type NetworkDest, type OutputConfig } from "../shared/outputs";
import type { MonitorInfo } from "../shared/types";
import { $, esc, toast } from "./dom";
import { ui } from "./state";
import { openPrefs, refreshOutputs } from "./show-view";
import { setNdiOutputs } from "./ndi-out";

/** What each display output's window was opened with (display, view, windowed), to notice changes. */
const opened = new Map<string, string>();
/** What each transport's senders were last set to, so unchanged lists aren't sent again. */
const netKeys: Record<NetworkDest, string> = { ndi: "", omt: "" };
let busy = false;
let again = false;

/**
 * The display an output goes to: the one with its remembered name, else its number, else (never
 * chosen) the first free display that isn't the operator's, or the only display there is.
 */
function displayFor(o: OutputConfig, monitors: MonitorInfo[], taken: Set<number>): MonitorInfo | undefined {
  if (o.placeholder) return undefined;
  const byName = o.monitorName ? monitors.find((m) => m.name === o.monitorName) : undefined;
  if (byName) return byName;
  const byIndex = monitors.find((m) => m.index === o.monitor);
  if (byIndex) return byIndex;
  return monitors.find((m) => !m.primary && !taken.has(m.index)) ?? (monitors.length === 1 ? monitors[0] : undefined);
}

/** Opens, closes and starts whatever differs from the outputs list. Calls arriving meanwhile run once after. */
export async function syncOutputs(): Promise<void> {
  if (busy) {
    again = true;
    return;
  }
  busy = true;
  try {
    do {
      again = false;
      await syncOnce();
    } while (again);
  } finally {
    busy = false;
  }
}

async function syncOnce(): Promise<void> {
  const list = loadOutputs();
  let changed = false;
  const off = (o: OutputConfig, why: string): void => {
    o.on = false;
    changed = true;
    if (why) toast(why);
  };

  // ---- display outputs
  let monitors: MonitorInfo[] = [];
  try {
    monitors = await invoke<MonitorInfo[]>("list_monitors");
  } catch (err) {
    console.error("could not list displays", err);
  }
  await refreshOutputs();
  const taken = new Set<number>();
  for (const o of list.filter((x) => x.dest === "display")) {
    const win = ui.outputs.find((w) => w.out === o.id);
    if (!o.on) {
      if (win) await invoke("close_output_id", { out: o.id });
      opened.delete(o.id);
      continue;
    }
    // Opened here before and gone now: closed with its own close button. It stays off.
    if (!win && opened.has(o.id)) {
      opened.delete(o.id);
      off(o, "");
      continue;
    }
    const mon = displayFor(o, monitors, taken);
    if (!mon) {
      off(o, `“${o.name}”: no display for it. Choose one in Preferences ▸ Displays.`);
      continue;
    }
    if (taken.has(mon.index)) {
      off(o, `“${o.name}” was switched off: another output already uses ${prettyDisplay(mon)}.`);
      continue;
    }
    taken.add(mon.index);
    if (o.monitor !== mon.index || o.monitorName !== mon.name) {
      o.monitor = mon.index;
      o.monitorName = mon.name;
      changed = true;
    }
    const sig = `${mon.index}|${o.view}|${o.windowed ? 1 : 0}`;
    // A window left open from before this window reloaded counts as ours if it's on the right display.
    if (win && !opened.has(o.id) && win.monitor_index === mon.index) opened.set(o.id, sig);
    if (win && opened.get(o.id) === sig) continue;
    try {
      if (win) await invoke("close_output_id", { out: o.id });
      await invoke("open_output", { monitorIndex: mon.index, role: o.view === "stage" ? "stage" : "audience", fullscreen: !o.windowed, out: o.id });
      opened.set(o.id, sig);
    } catch (err) {
      off(o, `“${o.name}” could not open: ${String(err)}`);
    }
  }
  // Windows from outputs since deleted or switched off.
  for (const w of ui.outputs) {
    if (w.out && !list.some((o) => o.id === w.out && o.on && o.dest === "display")) await invoke("close_output_id", { out: w.out });
  }

  // ---- NDI and OMT outputs: each transport runs one sender per output that is on.
  for (const dest of ["ndi", "omt"] as const) {
    const on = list.filter((o) => o.on && o.dest === dest);
    const key = JSON.stringify(on.map((o) => [o.id, o.ndiName, o.fps]));
    if (key === netKeys[dest]) continue;
    try {
      await invoke(`${dest}_set_sources`, {
        sources: on.map((o) => {
          const r = frameRateOf(o);
          return { id: o.id, name: o.ndiName ?? o.name, rate: { n: r.n, d: r.d } };
        }),
      });
      netKeys[dest] = key;
    } catch (err) {
      for (const o of on) o.on = false;
      changed = true;
      netKeys[dest] = "";
      toast(`${dest === "omt" ? "OMT" : "NDI"} could not start: ${String(err)}`);
    }
  }
  setNdiOutputs(list.filter((o) => o.on && isNetwork(o)));

  if (changed) {
    saveOutputs(list);
    void emit(OUTPUTS_EVENT);
  }
  renderOutputToggles();
}

/** Switches one output on or off from the toolbar. */
function toggle(id: string): void {
  const list = loadOutputs();
  const o = list.find((x) => x.id === id);
  if (!o) return;
  o.on = !o.on;
  saveOutputs(list);
  void emit(OUTPUTS_EVENT);
  renderOutputToggles();
  void syncOutputs();
}

/** Switches every output off (menu bar ▸ Display ▸ Close All Outputs). */
export function allOutputsOff(): void {
  saveOutputs(loadOutputs().map((o) => ({ ...o, on: false })));
  void emit(OUTPUTS_EVENT);
  void syncOutputs();
}

/** One small toggle per screen output, green while it is on. NDI sources are switched in Preferences ▸ Displays. */
export function renderOutputToggles(): void {
  const host = $("out-toggles");
  const list = loadOutputs().filter((o) => o.dest === "display");
  host.innerHTML = list.length
    ? list
        .map((o) => {
          const where = isNetwork(o) ? `${networkLabel(o)} “${o.ndiName}”` : o.monitorName ? `on ${o.monitorName}` : "display";
          const size = o.width ? ` · ${o.width}×${o.height}` : "";
          const label = isNetwork(o) ? o.name.replace(/^(NDI|OMT)\s+/i, "") || o.name : o.name;
          return `<button class="tbb out-btn${o.on ? " on" : ""}" data-id="${esc(o.id)}" aria-pressed="${o.on}" title="${esc(`${o.name}: ${where}${size}. Click to turn ${o.on ? "off" : "on"}; right-click for settings.`)}"><span class="tbb-ic"><span class="out-ring"></span></span><span class="tbb-lb">${esc(label)}${isNetwork(o) ? `<span class="out-ndi">${networkLabel(o)}</span>` : ""}</span></button>`;
        })
        .join("")
    : `<button class="tbb out-btn" data-act="setup" title="Set up screens, NDI and OMT"><span class="tbb-ic"><span class="out-ring"></span></span><span class="tbb-lb">Outputs</span></button>`;
}

/** Wires the toolbar toggles and keeps outputs in step with Preferences. Called once from wiring.ts. */
export function initOutputs(): void {
  const host = $("out-toggles");
  host.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!b) return;
    if (b.dataset.id) toggle(b.dataset.id);
    else openPrefs("displays:setup");
  });
  host.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    openPrefs("displays");
  });
  renderOutputToggles();
  void listen(OUTPUTS_EVENT, () => void syncOutputs());
  window.addEventListener("storage", (e) => e.key === OUTPUTS_STORAGE && void syncOutputs());
  // Back from another window: an output window may have been closed with its own button.
  window.addEventListener("focus", () => void syncOutputs());
  void syncOutputs();
}
