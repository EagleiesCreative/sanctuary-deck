// Updates from GitHub releases (src-tauri/src/update.rs). Checked quietly once after launch, and
// from Help ▸ Check for Updates…; nothing is installed until the operator says so, since
// installing closes the outputs and restarts the app.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ask, message } from "@tauri-apps/plugin-dialog";
import { toast } from "./dom";

interface Found {
  version: string;
  current: string;
  notes: string | null;
}

const isMac = navigator.userAgent.includes("Mac");
let busy = false;

/** Looks for a newer version; `manual` when the operator asked (from the menu). */
export async function checkForUpdates(manual: boolean): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const found = await invoke<Found | null>("update_check");
    if (!found) {
      if (manual) {
        await message(
          isMac
            ? "Automatic updates are for Windows for now. New Mac versions are on the Sanctuary Deck releases page on GitHub."
            : "You have the newest version of Sanctuary Deck.",
          { title: "Check for Updates" },
        );
      }
      return;
    }
    if (!manual) {
      toast(`Sanctuary Deck ${found.version} is available · Help ▸ Check for Updates… to install`, 10_000);
      return;
    }
    const notes = found.notes?.trim() ? `\n\n${found.notes.trim().slice(0, 600)}` : "";
    const install = await ask(
      `Sanctuary Deck ${found.version} is available (you have ${found.current}).${notes}\n\nInstalling closes all outputs and restarts the app.`,
      { title: "Update Available", okLabel: "Install and Restart", cancelLabel: "Later" },
    );
    if (!install) return;
    const off = await listen<[number, number | null]>("update-progress", ({ payload: [got, total] }) =>
      toast(total ? `Downloading update… ${Math.round((100 * got) / total)}%` : `Downloading update… ${Math.round(got / 1e6)} MB`, 5000),
    );
    try {
      await invoke("update_install");
    } finally {
      off();
    }
  } catch (err) {
    if (manual) await message(`Could not check for updates.\n\n${String(err)}`, { title: "Check for Updates", kind: "error" });
    else console.warn("Update check failed", err);
  } finally {
    busy = false;
  }
}

/** The quiet check, a little after launch so it doesn't compete with opening the library. */
export function initUpdates(): void {
  if (import.meta.env.DEV) return;
  window.setTimeout(() => void checkForUpdates(false), 15_000);
}
