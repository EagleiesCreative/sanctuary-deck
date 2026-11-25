// ---------------------------------------------------------------- Audience / Stage toggles

// The toolbar's Audience and Stage buttons only switch that screen on or off. Which display it
// goes to, and whether it opens as a window, are set in Preferences ▸ Displays; the toggle reuses
// the display that role last had, else the first free display that isn't the operator's own.
import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { outputWindowed, rememberOutputAssign, savedOutputAssign } from "../shared/render";
import type { MonitorInfo } from "../shared/types";
import { $, toast } from "./dom";
import { ui } from "./state";
import { openPrefs, refreshOutputs } from "./show-view";

type Toggled = "audience" | "stage";
const NAME: Record<Toggled, string> = { audience: "Audience", stage: "Stage" };

async function settle(): Promise<void> {
  // Windows take a moment to appear or go; then every window (Preferences too) re-reads them.
  await new Promise((r) => window.setTimeout(r, 250));
  await refreshOutputs();
  void emit("outputs-changed");
}

async function toggleOutput(role: Toggled): Promise<void> {
  await refreshOutputs();
  const open = ui.outputs.filter((o) => o.role === role);
  try {
    if (open.length) {
      for (const o of open) {
        rememberOutputAssign(role, o.monitor_index);
        await invoke("close_output", { monitorIndex: o.monitor_index });
      }
      return await settle();
    }
    const monitors = await invoke<MonitorInfo[]>("list_monitors");
    const busy = new Set(ui.outputs.map((o) => o.monitor_index));
    const free = (m: MonitorInfo): boolean => !busy.has(m.index);
    const saved = savedOutputAssign()[role];
    const mon =
      monitors.find((m) => m.index === saved && free(m)) ??
      monitors.find((m) => !m.primary && free(m)) ??
      // One screen only (rehearsing on a laptop): open as a window on it.
      (monitors.length === 1 && free(monitors[0]) ? monitors[0] : undefined);
    if (!mon) {
      toast(`No free display for ${NAME[role]}. Choose one in Preferences ▸ Displays.`);
      openPrefs("displays");
      return;
    }
    rememberOutputAssign(role, mon.index);
    await invoke("open_output", { monitorIndex: mon.index, role, fullscreen: !outputWindowed(mon, monitors.length) });
    await settle();
  } catch (err) {
    console.error("output toggle failed", err);
    toast(`Could not switch ${NAME[role]}: ${String(err)}`);
  }
}

export function initOutputToggles(): void {
  for (const role of ["audience", "stage"] as const) {
    const b = $(`out-${role}`);
    b.addEventListener("click", () => void toggleOutput(role));
    // Right-click goes to the full display setup.
    b.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      openPrefs("displays");
    });
  }
}
