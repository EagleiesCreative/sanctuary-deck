// ---------------------------------------------------------------- slide variables

// A text box can stand for a named variable ("Worship leader", "Copyright"). Each playlist keeps a
// value per name; every box with that name shows the playlist's value, on every slide and song. With
// no value set, a box shows its own text, so a song can keep its own copyright line.
//
// Reflow and imported lyrics only fill a slide's main text: new slides copy the layout (style,
// position and every other object) of the slide they continue.
import { uid } from "./store";
import type { Slide, Song, TextBox } from "./types";

export type Variables = Record<string, string>;

/** Names match without regard to case or extra spaces. */
export const varKey = (name: string): string => name.trim().replace(/\s+/g, " ").toLowerCase();

/** A variable name as typed, tidied: one space between words, at most 40 characters. */
export const cleanVarName = (name: string): string => name.replace(/\s+/g, " ").trim().slice(0, 40);

/** The playlist's value for a name, when it has one that isn't blank. */
export function varValue(vars: Variables | undefined, name: string): string | undefined {
  if (!vars) return undefined;
  const key = varKey(name);
  for (const [k, v] of Object.entries(vars)) if (varKey(k) === key && v.trim()) return v;
  return undefined;
}

/** What a box shows: the playlist's value for its variable, else its own text. */
export const boxText = (b: Pick<TextBox, "text" | "variable">, vars: Variables | undefined): string =>
  (b.variable ? varValue(vars, b.variable) : undefined) ?? b.text;

export interface VariableUse {
  name: string;
  /** Titles of the presentations that use it, in playlist order. */
  songs: string[];
  /** The boxes' own texts (what shows with no value set), without repeats. */
  defaults: string[];
}

/** Every variable the given presentations use, in the order they first appear. */
export function variablesIn(songs: readonly Song[]): VariableUse[] {
  const out = new Map<string, VariableUse>();
  for (const song of songs)
    for (const sl of song.slides)
      for (const b of sl.boxes ?? []) {
        if (!b.variable?.trim()) continue;
        const key = varKey(b.variable);
        let use = out.get(key);
        if (!use) out.set(key, (use = { name: cleanVarName(b.variable), songs: [], defaults: [] }));
        if (!use.songs.includes(song.title)) use.songs.push(song.title);
        const d = b.text.trim();
        if (d && !use.defaults.includes(d)) use.defaults.push(d);
      }
  return [...out.values()];
}

/** The values worth keeping: trimmed names, blank values dropped. Undefined when nothing is left. */
export function cleanVariables(vars: Variables): Variables | undefined {
  const out: Variables = {};
  for (const [k, v] of Object.entries(vars)) {
    const name = cleanVarName(k);
    if (name && v.trim()) out[name] = v.replace(/\r\n?/g, "\n").replace(/\s+$/, "");
  }
  return Object.keys(out).length ? out : undefined;
}

/** A plain-object check for values read from disk or another computer. */
export function asVariables(v: unknown): Variables | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: Variables = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) if (typeof val === "string") out[k] = val;
  return cleanVariables(out);
}

const copyBox = (b: TextBox): TextBox => ({ ...(JSON.parse(JSON.stringify(b)) as TextBox), id: uid() });

/**
 * The layout a new slide takes from the slide it continues: its preset, style, text position and
 * look, background, and copies of its other objects (text boxes keep their words). Not its words,
 * footer, sound or media cue.
 */
export function slideLayout(from: Slide | undefined): Partial<Slide> {
  if (!from) return {};
  const out: Partial<Slide> = {};
  if (from.presetId) out.presetId = from.presetId;
  if (from.style) out.style = { ...from.style };
  if (from.frame) out.frame = { ...from.frame };
  if (from.textLook) out.textLook = JSON.parse(JSON.stringify(from.textLook)) as Slide["textLook"];
  if (from.bg) out.bg = JSON.parse(JSON.stringify(from.bg)) as Slide["bg"];
  if (from.boxes?.length) {
    out.boxes = from.boxes.map(copyBox);
    if (from.textBelow) out.textBelow = from.textBelow;
  }
  return out;
}

/** A new slide with these words, laid out like `from`. */
export const continuationSlide = (from: Slide | undefined, label: string, text: string): Slide => ({
  ...slideLayout(from),
  id: uid(),
  label,
  text,
});

/** The variable boxes of a slide (text boxes that stand for a variable). */
export const variableBoxes = (sl: Slide): TextBox[] => (sl.boxes ?? []).filter((b) => b.variable?.trim());

/**
 * Gives a slide a template's variable boxes (from a preset): its own variable boxes are replaced,
 * keeping the words of any box with the same variable, so a song keeps its own copyright line.
 * Its other objects stay where they are.
 */
export function setVariableBoxes(sl: Slide, template: readonly TextBox[]): void {
  const boxes = sl.boxes ?? [];
  const below = Math.min(boxes.length, Math.max(0, sl.textBelow ?? 0));
  const own = new Map(variableBoxes(sl).map((b) => [varKey(b.variable!), b.text]));
  const keepUnder = boxes.slice(0, below).filter((b) => !b.variable?.trim());
  const keepOver = boxes.slice(below).filter((b) => !b.variable?.trim());
  const added = template.map((t) => {
    const b = copyBox(t);
    const text = own.get(varKey(b.variable ?? ""));
    if (text !== undefined) b.text = text;
    return b;
  });
  const next = [...keepUnder, ...keepOver, ...added];
  sl.boxes = next.length ? next : undefined;
  if (keepUnder.length) sl.textBelow = keepUnder.length;
  else delete sl.textBelow;
}

/** Compares variable boxes by name, place and style (not their ids or words). */
export const variableLayoutKey = (boxes: readonly TextBox[]): string =>
  JSON.stringify(boxes.map(({ id: _id, text: _t, ...rest }) => ({ ...rest, variable: varKey(rest.variable ?? "") })));
