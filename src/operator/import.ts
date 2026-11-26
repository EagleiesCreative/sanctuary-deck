import { parsePptx, type PptxDeck } from "../shared/pptx";
import { uid } from "../shared/store";
import { type Song } from "../shared/types";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { message as alertBox } from "@tauri-apps/plugin-dialog";
import { baseName, extOf } from "./dom";
import { mediaFolder, mediaFolderHeader } from "./media-folder";

// ---------------------------------------------------------------- import

export function reportError(what: string, err: unknown): void {
  console.error(what, err);
  void alertBox(`${what}\n\n${err instanceof Error ? err.message : String(err)}`, { title: "Sanctuary Deck", kind: "error" });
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

/** Reads a PowerPoint deck's text and big pictures. Old .ppt files can't be read. */
export async function readPptx(path: string): Promise<PptxDeck> {
  if (extOf(path) === "ppt") throw new Error("Old .ppt files can't be read. In PowerPoint, choose File > Save As > .pptx, then import that.");
  return parsePptx(await readBytes(path));
}

/** A deck's text, one slide per PowerPoint slide, with a big picture kept as that slide's background. */
export async function pptxTextSlides(deck: PptxDeck): Promise<Song["slides"]> {
  const slides: Song["slides"] = [];
  for (const s of deck.slides) {
    const slide: Song["slides"][number] = { id: uid(), label: s.label, text: s.text };
    if (s.image) slide.bg = { kind: "image", path: await saveMedia(s.image.bytes, s.image.ext) };
    slides.push(slide);
  }
  return slides;
}

/**
 * Every slide exactly as designed, as a picture: PowerPoint (Windows) or Keynote (Mac) exports
 * them into the team media folder when one is set, else the app's own.
 */
export async function pptxPictureSlides(path: string): Promise<Song["slides"]> {
  const pics = await invoke<string[]>("pptx_slide_images", { path, teamDir: mediaFolder() || null });
  return pics.map((p, i) => ({ id: uid(), label: `Slide ${i + 1}`, text: "", bg: { kind: "image", path: p } }));
}
