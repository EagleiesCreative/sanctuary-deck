import { parsePptx } from "../shared/pptx";
import { uid } from "../shared/store";
import { type Song } from "../shared/types";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { message as alertBox } from "@tauri-apps/plugin-dialog";
import { baseName, extOf, fileTitle, toast, plural } from "./dom";
import { lib } from "./state";
import { addToPlaylist } from "./playlist";
import { renderLibrary } from "./library";
import { mediaFolderHeader } from "./media-folder";

// ---------------------------------------------------------------- import

export function reportError(what: string, err: unknown): void {
  console.error(what, err);
  void alertBox(`${what}\n\n${err instanceof Error ? err.message : String(err)}`, { title: "Stagecast", kind: "error" });
}

export async function readBytes(path: string): Promise<ArrayBuffer> {
  const res = await fetch(convertFileSrc(path));
  if (!res.ok) throw new Error(`Could not read ${baseName(path)}.`);
  return res.arrayBuffer();
}

/** Writes bytes (a pasted or extracted picture) into the app's media folder and returns the path. */
/** Saves a pasted or PowerPoint picture: into the team media folder's "Imported" when one is set. */
export const saveMedia = (bytes: Uint8Array, ext: string): Promise<string> =>
  invoke<string>("save_media", bytes, { headers: { "x-ext": ext, ...mediaFolderHeader() } });

/** A PowerPoint deck becomes one presentation: its text per slide, with a big picture as that slide's background. */
export async function importPptx(path: string): Promise<void> {
  try {
    if (extOf(path) === "ppt") throw new Error("Old .ppt files can't be read. In PowerPoint, choose File > Save As > .pptx, then import that.");
    const deck = parsePptx(await readBytes(path));
    const slides: Song["slides"] = [];
    for (const s of deck.slides) {
      const slide: Song["slides"][number] = { id: uid(), label: s.label, text: s.text };
      if (s.image) slide.bg = { kind: "image", path: await saveMedia(s.image.bytes, s.image.ext) };
      slides.push(slide);
    }
    const song: Song = { id: uid(), kind: "song", title: fileTitle(path), author: "PowerPoint", slides, bg: { kind: "transparent" } };
    lib.songs.push(song);
    addToPlaylist(song.id);
    renderLibrary();
    toast(`Imported “${song.title}” · ${plural(slides.length, "slide")}`);
  } catch (err) {
    reportError(`Could not import ${baseName(path)}.`, err);
  }
}
