import { BUNDLE_EXT } from "../shared/bundle";
import { importBundle } from "./bundle";
import { dropTitleLine, parseLyrics, reflowLyrics, uid, titleFromText } from "../shared/store";
import { type Slide, type Song, LYRICS_BG } from "../shared/types";
import { setVariableBoxes } from "../shared/variables";
import { readImage, readText } from "@tauri-apps/plugin-clipboard-manager";
import { open } from "@tauri-apps/plugin-dialog";
import { $, esc, plural, toast, fileTitle, baseName, extOf, PPTX_EXT, TEXT_EXT, IMAGE_EXT, VIDEO_EXT, AUDIO_EXT } from "./dom";
import { ui, lib, persist } from "./state";
import { addToPlaylist } from "./playlist";
import { ensureFolder, renderLibrary } from "./library";
import { folderTitle, songFolderNames } from "../shared/store";
import { invoke } from "@tauri-apps/api/core";
import { openEditor } from "./editor/split";
import { readBytes, reportError, saveMedia, readPptx, pptxTextSlides, pptxPictureSlides } from "./import";
import { addMediaPaths } from "./media";
import { setBin } from "./tabs";
import { intoMediaFolder } from "./media-folder";

// ---------------------------------------------------------------- lyrics import dialog

interface TextImport {
  title: string;
  text: string;
  /** The folder the file came from, when a folder was imported. */
  folder?: string;
}
/** The choices made in the import dialog; remembered for next time. */
interface ImportChoice {
  /** Maximum lines per slide; 0 keeps the blank-line breaks as written. */
  lines: number;
  /** Text preset for the new presentations; "" uses the default look. */
  presetId: string;
  /** "end", "none" (library only) or "sec:<playlist header id>". */
  target: string;
  /** PowerPoint: each slide as a picture, or only its text. */
  pptxMode: "pictures" | "text";
}

const IMPORT_PREFS = "stagecast.import";
const importDlg = $<HTMLDialogElement>("import-dlg");
const impTitle = $<HTMLInputElement>("imp-title");
const impLines = $<HTMLSelectElement>("imp-lines");
const impPreset = $<HTMLSelectElement>("imp-preset");
const impTarget = $<HTMLSelectElement>("imp-target");
const impFolder = $<HTMLSelectElement>("imp-folder");
/** The song-folder choice that files each song in the folder its file came from. */
const FROM_SOURCE = "::from-source::";

function loadImportChoice(): ImportChoice {
  const fallback: ImportChoice = { lines: 2, presetId: "", target: "end", pptxMode: "pictures" };
  try {
    return { ...fallback, ...(JSON.parse(localStorage.getItem(IMPORT_PREFS) ?? "{}") as Partial<ImportChoice>) };
  } catch {
    return fallback;
  }
}

/** Lyrics split into slides the way the dialog's choice will split them. */
function importSlides(text: string, lines: number, presetId = ""): Slide[] {
  return withPresetBoxes(parseLyrics(lines > 0 ? reflowLyrics(text, lines) : text), presetId);
}

/** The words fill each slide's main text; the preset's variable boxes (worship leader, copyright…) go on every slide. */
function withPresetBoxes(slides: Slide[], presetId: string): Slide[] {
  const boxes = presetId ? lib.presets.find((p) => p.id === presetId)?.boxes : undefined;
  if (boxes?.length) for (const sl of slides) setVariableBoxes(sl, boxes);
  return slides;
}

/** Asks how to turn imported lyrics (or a PowerPoint deck, when `pptxSlides` is given) into presentations. Resolves null when cancelled. */
function askImport(items: TextImport[], source: string, pptxSlides?: number): Promise<(ImportChoice & { title: string; edit: boolean; folder: string }) | null> {
  const last = loadImportChoice();
  const single = items.length === 1;
  const pptx = pptxSlides !== undefined;
  let mode: ImportChoice["pptxMode"] = pptx && !items[0]?.text ? "pictures" : last.pptxMode;
  $("imp-heading").textContent = pptx ? "Import PowerPoint" : "Import lyrics";
  $("imp-mode-row").hidden = !pptx;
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
  // A whole folder of songs goes to the library, not the running order (that can be changed here).
  const sourceFolders = [...new Set(items.map((it) => it.folder).filter((f): f is string => !!f))];
  if (sourceFolders.length) impTarget.value = "none";
  // Song folder: the folders they came from, one already there, or none.
  const existing = songFolderNames(lib);
  impFolder.innerHTML = [
    ...(sourceFolders.length
      ? [
          `<option value="${FROM_SOURCE}">${esc(
            sourceFolders.length === 1
              ? `“${folderTitle(sourceFolders[0])}” (the folder's name)`
              : `Their own folders (${sourceFolders.slice(0, 3).map(folderTitle).join(", ")}${sourceFolders.length > 3 ? "…" : ""})`,
          )}</option>`,
        ]
      : []),
    `<option value="">No folder</option>`,
    ...existing.map((f) => `<option value="${esc(f)}">${esc(folderTitle(f))}</option>`),
  ].join("");
  impFolder.value = sourceFolders.length ? FROM_SOURCE : existing.includes(ui.songFolder) ? ui.songFolder : "";
  $("imp-folder-row").hidden = false;

  const showCount = (): void => {
    const pictures = pptx && mode === "pictures";
    // Pictures keep the deck's slides; "As written" keeps one slide per PowerPoint slide.
    const n = pictures || (pptx && impLines.value === "0") ? pptxSlides! : items.reduce((sum, it) => sum + importSlides(it.text, Number(impLines.value)).length, 0);
    $("imp-lines-row").hidden = pictures;
    $("imp-preset-row").hidden = pictures;
    $("imp-ok-edit").hidden = !single || ui.editMode || pictures;
    document.querySelectorAll<HTMLButtonElement>("#imp-mode [data-mode]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.mode === mode)));
    $("imp-count").textContent =
      (single ? plural(n, "slide") : `${plural(items.length, "presentation")} · ${plural(n, "slide")}`) +
      (pictures ? " · exported by PowerPoint (Windows) or Keynote (Mac)" : "");
  };
  impLines.onchange = showCount;
  $("imp-mode").onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-mode]");
    if (!b) return;
    mode = b.dataset.mode === "text" ? "text" : "pictures";
    showCount();
  };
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
        const choice: ImportChoice = { lines: Number(impLines.value), presetId: impPreset.value, target: impTarget.value, pptxMode: pptx ? mode : last.pptxMode };
        try {
          localStorage.setItem(IMPORT_PREFS, JSON.stringify(choice));
        } catch {
          /* not remembered */
        }
        resolve({ ...choice, title: impTitle.value.trim(), edit: rv === "edit", folder: impFolder.value });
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
  // A first line that only repeats the title ("KJ 1 Haleluya, Pujilah") isn't a slide.
  const items = raw.map((it) => ({ ...it, text: dropTitleLine(it.text, it.title).replace(/\r\n/g, "\n").trim() })).filter((it) => it.text);
  if (!items.length) {
    toast("Nothing to import: the text is empty");
    return;
  }
  const choice = await askImport(items, source);
  if (!choice) return;
  const songs: Song[] = items.map((it, i) => {
    const folder = choice.folder === FROM_SOURCE ? (it.folder ?? "") : choice.folder;
    return {
      id: uid(),
      kind: "song",
      title: (items.length === 1 && choice.title) || it.title || `Imported ${i + 1}`,
      author: "",
      slides: importSlides(it.text, choice.lines, choice.presetId),
      bg: { ...LYRICS_BG },
      ...(choice.presetId ? { presetId: choice.presetId } : {}),
      ...(folder ? { folder } : {}),
    };
  });
  addImported(songs, choice);
}

/** Puts new presentations in the library and, unless "Library only", into the playlist. */
function addImported(songs: Song[], choice: ImportChoice & { edit: boolean }): void {
  lib.songs.push(...songs);
  const folders = [...new Set(songs.map((s) => s.folder).filter((f): f is string => !!f))];
  folders.forEach(ensureFolder);
  // Show where they went: the one folder they're all in.
  if (folders.length === 1 && songs.every((s) => s.folder === folders[0])) ui.songFolder = folders[0];
  if (choice.target !== "none") {
    let at = importIndex(choice.target);
    for (const s of songs) addToPlaylist(s.id, at++);
  }
  persist();
  renderLibrary();
  toast(songs.length === 1 ? `Imported “${songs[0].title}” · ${plural(songs[0].slides.length, "slide")}` : `Imported ${plural(songs.length, "presentation")}`);
  if (songs.length === 1 && choice.edit && !ui.editMode) openEditor(songs[0]);
}

/** A PowerPoint deck: asks pictures or text (and, for text, lines per slide and preset), then adds it. */
async function importPptxFile(path: string): Promise<void> {
  let deck;
  try {
    deck = await readPptx(path);
  } catch (err) {
    reportError(`Could not import ${baseName(path)}.`, err);
    return;
  }
  const text = deck.slides.map((s) => s.text.trim()).filter(Boolean).join("\n\n");
  const choice = await askImport([{ title: fileTitle(path), text }], baseName(path), deck.slides.length);
  if (!choice) return;
  const title = choice.title || fileTitle(path);
  try {
    let slides: Song["slides"];
    if (choice.pptxMode === "pictures") {
      toast(`Exporting the slides of “${title}”…`);
      slides = await pptxPictureSlides(path);
    } else if (choice.lines === 0) slides = withPresetBoxes(await pptxTextSlides(deck), choice.presetId);
    else slides = importSlides(text, choice.lines, choice.presetId);
    if (!slides.length) throw new Error("The deck has no slides with text. Try “Slides as pictures”.");
    const pictures = choice.pptxMode === "pictures";
    addImported(
      [
        {
          id: uid(),
          kind: "song",
          title,
          author: "PowerPoint",
          slides,
          bg: pictures ? { kind: "color", value: "#000000" } : { kind: "transparent" },
          ...(!pictures && choice.presetId ? { presetId: choice.presetId } : {}),
          ...(choice.folder && choice.folder !== FROM_SOURCE ? { folder: choice.folder } : {}),
        },
      ],
      choice,
    );
  } catch (err) {
    reportError(`Could not import ${baseName(path)}.`, err);
  }
}

async function importTextFiles(files: { path: string; folder?: string | null }[], source?: string): Promise<void> {
  const items: TextImport[] = [];
  const failed: string[] = [];
  for (const f of files) {
    try {
      items.push({ title: fileTitle(f.path), text: new TextDecoder().decode(await readBytes(f.path)), ...(f.folder ? { folder: f.folder } : {}) });
    } catch {
      failed.push(baseName(f.path));
    }
  }
  if (failed.length) toast(`Couldn't read ${failed.length === 1 ? `“${failed[0]}”` : plural(failed.length, "file")}; the rest are imported`);
  if (items.length) await importTexts(items, source ?? (files.length === 1 ? baseName(files[0].path) : `${plural(files.length, "text file")}`));
}

/** Asks for a folder of text files (subfolders too); each file becomes a song in a folder of the same name. */
export async function importFolder(): Promise<void> {
  const picked = await open({ directory: true, multiple: true, title: "Choose a folder of song text files" });
  const dirs = Array.isArray(picked) ? picked : picked ? [picked] : [];
  if (dirs.length) await importPaths(dirs);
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
  const maybeFolders: string[] = [];
  for (const path of paths) {
    const ext = extOf(path);
    if (ext === BUNDLE_EXT) await importBundle(path);
    else if (PPTX_EXT.includes(ext)) await importPptxFile(path);
    else if (TEXT_EXT.includes(ext)) texts.push(path);
    else if (IMAGE_EXT.includes(ext) || VIDEO_EXT.includes(ext) || AUDIO_EXT.includes(ext)) media.push(path);
    else maybeFolders.push(path);
  }
  // Folders (dropped or chosen): every text file in them, each with the folder it sits in.
  let found: { path: string; folder: string | null }[] = [];
  if (maybeFolders.length) {
    try {
      found = (await invoke<{ path: string; folder: string | null }[]>("text_files_in", { paths: maybeFolders })).filter((f) => f.folder);
    } catch (err) {
      reportError("Could not read the folder.", err);
    }
    if (!found.length && !texts.length && !media.length) {
      toast(maybeFolders.length === 1 ? `No text files (.txt or .md) in “${baseName(maybeFolders[0])}”` : "No text files (.txt or .md) found there");
    }
  }
  if (texts.length || found.length) {
    const folders = [...new Set(found.map((f) => f.folder!))];
    const source = found.length && !texts.length ? `${plural(found.length, "text file")} from ${folders.length === 1 ? `“${folders[0]}”` : plural(folders.length, "folder")}` : undefined;
    await importTextFiles([...texts.map((path) => ({ path })), ...found], source);
  }
  if (media.length) {
    addMediaPaths(await intoMediaFolder(media));
    setBin("media");
  }
}

export async function pickAndImport(name: string, extensions: string[]): Promise<void> {
  const picked = await open({ multiple: true, filters: [{ name, extensions }] });
  if (Array.isArray(picked)) await importPaths(picked);
}
