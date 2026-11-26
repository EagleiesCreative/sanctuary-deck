// ---------------------------------------------------------------- video inputs

// The named video inputs set up in Preferences ▸ Inputs ("Stage camera" on the USB capture card,
// "Pastor cam"…). Devices differ per computer, so the list lives in this computer's storage, not
// in the shared library. Each input remembers its device's id and name: the id is what the system
// uses, the name finds the device again when the id changes (a capture card moved to another port).
import type { CameraInfo } from "./camera";

export interface VideoInput {
  id: string;
  name: string;
  /** The system's id for the device; empty = none chosen yet. */
  deviceId: string;
  /** The device's own name, as the system gave it when chosen. */
  deviceLabel: string;
}

export const INPUTS_STORAGE = "stagecast.videoInputs";
/** Sent when the list changes, so every window shows the same inputs. */
export const INPUTS_EVENT = "video-inputs";

export function loadInputs(): VideoInput[] {
  try {
    const raw = JSON.parse(localStorage.getItem(INPUTS_STORAGE) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((x): x is VideoInput => !!x && typeof x === "object" && typeof (x as VideoInput).id === "string")
      .map((x) => ({ id: x.id, name: String(x.name || "Input"), deviceId: String(x.deviceId ?? ""), deviceLabel: String(x.deviceLabel ?? "") }));
  } catch {
    return [];
  }
}

export function saveInputs(list: VideoInput[]): void {
  try {
    localStorage.setItem(INPUTS_STORAGE, JSON.stringify(list));
  } catch {
    /* storage unavailable: the list lasts until restart */
  }
}

/** "Input 1", "Input 2"… whichever number is free. */
export function nextInputName(list: VideoInput[]): string {
  const names = new Set(list.map((i) => i.name));
  let n = list.length + 1;
  while (names.has(`Input ${n}`)) n++;
  return `Input ${n}`;
}

/** The device an input means on this computer now: by id, else by name; undefined when it isn't plugged in. */
export function deviceFor(input: VideoInput, cams: CameraInfo[]): CameraInfo | undefined {
  if (!input.deviceId && !input.deviceLabel) return undefined;
  return cams.find((c) => c.deviceId === input.deviceId) ?? (input.deviceLabel ? cams.find((c) => c.label === input.deviceLabel) : undefined);
}
