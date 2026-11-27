// Looks: saved sets of layers for the audience screens (the Layout window's presets). A look
// remembers, per screen, which layers it draws; making it live copies them onto the screens.
// Kept per computer next to the outputs, since the screens it names belong to this machine.
import { OUTPUT_LAYERS, type OutputConfig, type OutputLayer } from "./outputs";

export type Layers = Record<OutputLayer, boolean>;

export interface Look {
  id: string;
  name: string;
  /** Layers per output id. Screens added after the look was saved keep their own layers. */
  screens: Record<string, Layers>;
}

export const LOOKS_STORAGE = "stagecast.looks";

const isAudience = (o: OutputConfig): boolean => o.view !== "stage";

function cleanLayers(raw: unknown): Layers | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const out = {} as Layers;
  for (const l of OUTPUT_LAYERS) out[l.id] = r[l.id] === true;
  return out;
}

/** Reads looks from stored JSON, dropping anything malformed. */
export function parseLooks(raw: unknown): Look[] {
  if (!Array.isArray(raw)) return [];
  const looks: Look[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object" || typeof x.id !== "string") continue;
    const screens: Record<string, Layers> = {};
    for (const [id, l] of Object.entries((x.screens ?? {}) as Record<string, unknown>)) {
      const c = cleanLayers(l);
      if (c) screens[id] = c;
    }
    looks.push({ id: x.id, name: typeof x.name === "string" && x.name.trim() ? x.name.trim() : "Look", screens });
  }
  return looks;
}

/** The audience screens' layers as they are now, as a look. */
export function captureLook(outputs: OutputConfig[], id: string, name: string): Look {
  const screens: Record<string, Layers> = {};
  for (const o of outputs) if (isAudience(o)) screens[o.id] = { ...o.layers };
  return { id, name, screens };
}

/** Copies a look's layers onto the screens it knows; other screens stay as they are. */
export function applyLook(look: Look, outputs: OutputConfig[]): OutputConfig[] {
  return outputs.map((o) => (isAudience(o) && look.screens[o.id] ? { ...o, layers: { ...look.screens[o.id] } } : o));
}

/** True when every audience screen the look knows shows exactly the look's layers. */
export function lookIsLive(look: Look, outputs: OutputConfig[]): boolean {
  const known = outputs.filter((o) => isAudience(o) && look.screens[o.id]);
  return known.length > 0 && known.every((o) => OUTPUT_LAYERS.every((l) => o.layers[l.id] === look.screens[o.id][l.id]));
}

export function loadLooks(): Look[] {
  try {
    return parseLooks(JSON.parse(localStorage.getItem(LOOKS_STORAGE) ?? "[]"));
  } catch {
    return [];
  }
}

export function saveLooks(looks: Look[]): void {
  try {
    localStorage.setItem(LOOKS_STORAGE, JSON.stringify(looks));
  } catch {
    /* session only */
  }
}
