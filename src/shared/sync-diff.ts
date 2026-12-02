// The shared library folder, seen from the page: one file per song, per service, and one for the
// look (theme + text presets). These helpers are pure so they can be tested without Tauri; the
// operator side (operator/sync.ts) does the writing and listening.
import type { Library } from "./store";
import { asVariables } from "./variables";
import { DEFAULT_THEME, type Service, type Song, type TextPreset, type Theme } from "./types";

export type ItemKind = "song" | "service" | "look";

/** The key of an item's file: "song:<id>", "service:<id>" or "look". */
export const keyOf = (kind: ItemKind, id: string): string => (kind === "look" ? "look" : `${kind}:${id}`);

export function parseKey(key: string): { kind: ItemKind; id: string } {
  if (key === "look") return { kind: "look", id: "look" };
  const at = key.indexOf(":");
  return { kind: key.slice(0, at) as ItemKind, id: key.slice(at + 1) };
}

/** Text as JSON.stringify writes it, so a file read back compares equal to what we'd write. */
export const canonical = (json: string): string => JSON.stringify(JSON.parse(json));

type Shared = Pick<Library, "songs" | "services" | "theme" | "presets">;

/** Every file the library is shared as, by key. */
export function sharedFiles(lib: Shared): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of lib.songs) out.set(keyOf("song", s.id), JSON.stringify(s));
  for (const s of lib.services) out.set(keyOf("service", s.id), JSON.stringify(s));
  out.set("look", JSON.stringify({ theme: lib.theme, presets: lib.presets }));
  return out;
}

/** What to write and remove so the folder matches `now`, given what it held at `last`. */
export function changedFiles(now: Map<string, string>, last: Map<string, string>): { write: [string, string][]; remove: string[] } {
  const write: [string, string][] = [];
  for (const [k, v] of now) if (last.get(k) !== v) write.push([k, v]);
  const remove = [...last.keys()].filter((k) => !now.has(k));
  return { write, remove };
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A song file from another computer, checked just enough that the app can't trip over it. */
export function asSong(v: unknown, id: string): Song | null {
  if (!isObj(v) || v.id !== id || typeof v.title !== "string" || !Array.isArray(v.slides)) return null;
  const slides = v.slides.filter((s): s is Song["slides"][number] => isObj(s) && typeof s.id === "string" && typeof s.text === "string");
  return { ...(v as unknown as Song), author: typeof v.author === "string" ? v.author : "", slides };
}

export function asService(v: unknown, id: string): Service | null {
  if (!isObj(v) || v.id !== id || typeof v.name !== "string" || !Array.isArray(v.items)) return null;
  const items = v.items.filter((p): p is Service["items"][number] => isObj(p) && typeof p.id === "string");
  return {
    id,
    name: v.name,
    date: typeof v.date === "string" ? v.date : undefined,
    items,
    ...(asVariables(v.variables) ? { variables: asVariables(v.variables) } : {}),
    updatedAt: typeof v.updatedAt === "number" ? v.updatedAt : 0,
  };
}

export function asLook(v: unknown): { theme: Theme; presets: TextPreset[] } | null {
  if (!isObj(v) || !isObj(v.theme)) return null;
  const presets = Array.isArray(v.presets) ? v.presets.filter((p): p is TextPreset => isObj(p) && typeof p.id === "string") : [];
  return { theme: { ...DEFAULT_THEME, ...(v.theme as Partial<Theme>) }, presets: presets.map((p) => ({ ...p, style: { ...DEFAULT_THEME, ...p.style } })) };
}

/**
 * Puts an item from the folder into the library (`json` null = it was deleted there).
 * A service is updated in place, keeping its `items` array, because `lib.playlist` may be that
 * very array. Returns false when the file wasn't usable (it's then left alone).
 */
export function applyIncoming(lib: Shared, kind: ItemKind, id: string, json: string | null): boolean {
  let parsed: unknown = null;
  if (json !== null) {
    try {
      parsed = JSON.parse(json);
    } catch {
      return false;
    }
  }
  if (kind === "song") {
    const at = lib.songs.findIndex((s) => s.id === id);
    if (json === null) {
      if (at >= 0) lib.songs.splice(at, 1);
      return true;
    }
    const song = asSong(parsed, id);
    if (!song) return false;
    if (at >= 0) lib.songs[at] = song;
    else lib.songs.push(song);
    return true;
  }
  if (kind === "service") {
    const at = lib.services.findIndex((s) => s.id === id);
    if (json === null) {
      if (at >= 0) lib.services.splice(at, 1);
      return true;
    }
    const svc = asService(parsed, id);
    if (!svc) return false;
    const old = lib.services[at];
    if (old) {
      old.items.splice(0, old.items.length, ...svc.items);
      old.name = svc.name;
      old.date = svc.date;
      if (svc.variables) old.variables = svc.variables;
      else delete old.variables;
      old.updatedAt = svc.updatedAt;
    } else lib.services.push(svc);
    return true;
  }
  if (json === null) return true; // the look can't be deleted; keep ours
  const look = asLook(parsed);
  if (!look) return false;
  lib.theme = look.theme;
  lib.presets = look.presets;
  return true;
}

/** Who made a conflict copy and when, for the conflicts dialog. */
export function describeCopy(file: string, modifiedSecs: number): { machine: string | null; at: Date } {
  const m = /\.conflict-(.+)-(\d{9,})\.json$/.exec(file);
  return m ? { machine: m[1], at: new Date(Number(m[2]) * 1000) } : { machine: null, at: new Date(modifiedSecs * 1000) };
}
