import { parseLyrics, reflowLyrics, uid, titleFromText } from "../shared/store";
import { type Slide, type Song, LYRICS_BG } from "../shared/types";
import { readImage, readText } from "@tauri-apps/plugin-clipboard-manager";
import { open } from "@tauri-apps/plugin-dialog";
import { $, esc, plural, toast, fileTitle, baseName, extOf, PPTX_EXT, TEXT_EXT, IMAGE_EXT, VIDEO_EXT, AUDIO_EXT } from "./dom";
import { ui, lib, persist } from "./state";
import { addToPlaylist } from "./playlist";
import { renderLibrary } from "./library";
import { openEditor } from "./editor/split";
import { readBytes, reportError, saveMedia, importPptx } from "./import";
import { addMediaPaths } from "./media";
import { setBin } from "./tabs";
import { intoMediaFolder } from "./media-folder";

// ---------------------------------------------------------------- lyrics import dialog

interface TextImport {
  title: string;
  text: string;
}
/** The choices made in the import dialog; remembered for next time. */
interface ImportChoice {
  /** Maximum lines per slide; 0 keeps the blank-line breaks as written. */
  lines: number;
  /** Text preset for the new presentations; "" uses the default look. */
  presetId: string;
  /** "end", "none" (library only) or "sec:<playlist header id>". */
  target: string;
}

const IMPORT_PREFS = "stagecast.import";
const importDlg = $<HTMLDialogElement>("import-dlg");
const impTitle = $<HTMLInputElement>("imp-title");
const impLines = $<HTMLSelectElement>("imp-lines");
const impPreset = $<HTMLSelectElement>("imp-preset");
const impTarget = $<HTMLSelectElement>("imp-target");

function loadImportChoice(): ImportChoice {
  const fallback: ImportChoice = { lines: 2, presetId: "", target: "end" };
  try {
    return { ...fallback, ...(JSON.parse(localStorage.getItem(IMPORT_PREFS) ?? "{}") as Partial<ImportChoice>) };
  } catch {
    return fallback;
  }
}

/** Lyrics split into slides the way the dialog's choice will split them. */
function importSlides(text: string, lines: number): Slide[] {
  return parseLyrics(lines > 0 ? reflowLyrics(text, lines) : text);
}

/** Asks how to turn imported lyrics into presentations. Resolves null when cancelled. */
function askImport(items: TextImport[], source: string): Promise<(ImportChoice & { title: string; edit: boolean }) | null> {
  const last = loadImportChoice();
  const single = items.length === 1;
  $("imp-sub").textContent = source;
  $("imp-title-row").hidden = !single;
  // The editor shows one presentation, so "Import & Edit" is offered only for a single item,
  // and not while the editor is open (it would replace the presentation being edited).
  $("imp-ok-edit").hidden = !single || ui.editMode;
  impTitle.value = single ? items[0].title : "";
  impLines.value = String(last.lines);
  if (!impLines.value) impLines.value = "2";
  impPreset.innerHTML =
    `<option value="">Default look</option>` + lib.presets.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");
  impPreset.value = lib.presets.some((p) => p.id === last.presetId) ? last.presetId : "";
  const sections = lib.playlist.filter((p) => p.header);
  impTarget.innerHTML = [
    `<option value="end">End of playlist</option>`,
    ...sections.map((p) => `<option value="sec:${esc(p.id)}">Section: ${esc(p.header!.title)}</option>`),
    `<option value="none">Library only</option>`,
  ].join("");
  impTarget.value = [...impTarget.options].some((o) => o.value === last.target) ? last.target : "end";

  const showCount = (): void => {
    const n = items.reduce((sum, it) => sum + importSlides(it.text, Number(impLines.value)).length, 0);
    $("imp-count").textContent = single ? `${plural(n, "slide")}` : `${plural(items.length, "presentation")} · ${plural(n, "slide")}`;
  };
  impLines.onchange = showCount;
  showCount();

  importDlg.returnValue = "";
  importDlg.showModal();
  (single ? impTitle : impLines).focus();
  return new Promise((resolve) => {
    importDlg.addEventListener(
      "close",
      () => {
        const rv = importDlg.returnValue;
        if (rv !== "ok" && rv !== "edit") return resolve(null);
        const choice: ImportChoice = { lines: Number(impLines.value), presetId: impPreset.value, target: impTarget.value };
        try {
          localStorage.setItem(IMPORT_PREFS, JSON.stringify(choice));
        } catch {
          /* not remembered */
        }
        resolve({ ...choice, title: impTitle.value.trim(), edit: rv === "edit" });
      },
      { once: true },
    );
  });
}

/** Playlist position for an import target: the end of the chosen section, or the end of the playlist. */
function importIndex(target: string): number {
  if (target.startsWith("sec:")) {
    const h = lib.playlist.findIndex((p) => p.id === target.slice(4));
    if (h >= 0) {
      let i = h + 1;
      while (i < lib.playlist.length && !lib.playlist[i].header) i++;
      return i;
    }
  }
  return lib.playlist.length;
}

/** Lyrics from text files or the clipboard: asks how to split and where to put them, then adds them. */
async function importTexts(raw: TextImport[], source: string): Promise<void> {
  const items = raw.map((it) => ({ ...it, text: it.text.replace(/\r\n/g, "\n").trim() })).filter((it) => it.text);
  if (!items.length) {
    toast("Nothing to import: the text is empty");
    return;
  }
  const choice = await askImport(items, source);
  if (!choice) return;
  const songs: Song[] = items.map((it, i) => ({
    id: uid(),
    kind: "song",
    title: (items.length === 1 && choice.title) || it.title || `Imported ${i + 1}`,
    author: "",
    slides: importSlides(it.text, choice.lines),
    bg: { ...LYRICS_BG },
    ...(choice.presetId ? { presetId: choice.presetId } : {}),
  }));
  lib.songs.push(...songs);
  if (choice.target !== "none") {
    let at = importIndex(choice.target);
    for (const s of songs) addToPlaylist(s.id, at++);
  }
  persist();
  renderLibrary();
  toast(songs.length === 1 ? `Imported “${songs[0].title}” · ${plural(songs[0].slides.length, "slide")}` : `Imported ${plural(songs.length, "presentation")}`);
  if (songs.length === 1 && choice.edit && !ui.editMode) openEditor(songs[0]);
}

async function importTextFiles(paths: string[]): Promise<void> {
  const items: TextImport[] = [];
  for (const path of paths) {
    try {
      items.push({ title: fileTitle(path), text: new TextDecoder().decode(await readBytes(path)) });
    } catch (err) {
      reportError(`Could not import ${baseName(path)}.`, err);
    }
  }
  if (items.length) await importTexts(items, paths.length === 1 ? baseName(paths[0]) : `${plural(paths.length, "text file")}`);
}

async function rgbaToPng(rgba: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not encode the image.");
  return new Uint8Array(await blob.arrayBuffer());
}

/** Adds the clipboard's image to the media library. Returns false when there is none. */
export async function pasteImage(): Promise<boolean> {
  try {
    const img = await readImage();
    const { width, height } = await img.size();
    const path = await saveMedia(await rgbaToPng(await img.rgba(), width, height), "png");
    const stamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    addMediaPaths([path], `Pasted image ${stamp}`);
    setBin("media");
    return true;
  } catch {
    return false;
  }
}

/** Clipboard text goes through the import dialog; otherwise a clipboard image goes to Media. */
export async function importClipboard(): Promise<void> {
  let text = "";
  try {
    text = (await readText())?.trim() ?? "";
  } catch {
    /* no text on the clipboard */
  }
  if (text) return importTexts([{ title: titleFromText(text), text }], "From the clipboard");
  if (!(await pasteImage())) toast("Nothing to paste: the clipboard has no text or image");
}

/** Routes files from a drop or a file dialog by type. */
export async function importPaths(paths: string[]): Promise<void> {
  const media: string[] = [];
  const texts: string[] = [];
  for (const path of paths) {
    const ext = extOf(path);
    if (PPTX_EXT.includes(ext)) await importPptx(path);
    else if (TEXT_EXT.includes(ext)) texts.push(path);
    else if (IMAGE_EXT.includes(ext) || VIDEO_EXT.includes(ext) || AUDIO_EXT.includes(ext)) media.push(path);
  }
  if (texts.length) await importTextFiles(texts);
  if (media.length) {
    addMediaPaths(await intoMediaFolder(media));
    setBin("media");
  }
}

export async function pickAndImport(name: string, extensions: string[]): Promise<void> {
  const picked = await open({ multiple: true, filters: [{ name, extensions }] });
  if (Array.isArray(picked)) await importPaths(picked);
}
