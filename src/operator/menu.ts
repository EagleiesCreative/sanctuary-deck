import { openMacros } from "./macros";
import { type Theme } from "../shared/types";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { refreshOutputs, openLayout, openPrefs, renderStack } from "./show-view";
import { $, PPTX_EXT, TEXT_EXT } from "./dom";
import { openEditor, editSelected, refreshEditor } from "./editor/split";
import { addSection, removeItem } from "./playlist";
import { setBin } from "./tabs";
import { importMedia, openInputs } from "./media";
import { toggleListening } from "./listen";
import { pickAndImport, importClipboard, importFolder, importPaths } from "./import-dialog";
import { importBibleFile } from "./scripture";
import { pickBundle } from "./bundle";
import { checkForUpdates } from "./updates";
import { openVariables } from "./variables";
import { ui, openKeys, lib, persist } from "./state";
import { next, prev, toggleBlackout, toggleClear, clearAll } from "./navigation";
import { menuUndo } from "./editor/undo";
import { push } from "./frame";
import { allOutputsOff } from "./outputs";

// ---------------------------------------------------------------- menu bar, drop and paste

async function closeOutputs(): Promise<void> {
  // Outputs from the list are switched off (so they don't come back); anything else is closed.
  allOutputsOff();
  await invoke("close_all_outputs");
  window.setTimeout(() => void refreshOutputs(), 250);
}

function stepZoom(delta: number): void {
  const z = $<HTMLInputElement>("zoom");
  z.value = String(Math.min(Number(z.max), Math.max(Number(z.min), Number(z.value) + delta)));
  z.dispatchEvent(new Event("input"));
}

/** Menu bar actions. The native menu sends these ids. */
const MENU: Record<string, () => void> = {
  new_song: () => openEditor(null),
  new_section: () => addSection(),
  import_media: () => {
    setBin("media");
    void importMedia();
  },
  import_pptx: () => void pickAndImport("PowerPoint", PPTX_EXT),
  import_text: () => void pickAndImport("Text", TEXT_EXT),
  import_folder: () => void importFolder(),
  import_clipboard: () => void importClipboard(),
  import_bible: () => void importBibleFile(),
  import_bundle: () => void pickBundle(),
  check_updates: () => void checkForUpdates(true),
  close_outputs: () => void closeOutputs(),
  edit_song: () => editSelected("edit"),
  variables: () => openVariables(),
  remove_item: () => {
    if (ui.selected >= 0) void removeItem(ui.selected);
  },
  view_songs: () => setBin("songs"),
  view_scripture: () => setBin("scripture"),
  view_media: () => setBin("media"),
  zoom_in: () => stepZoom(20),
  zoom_out: () => stepZoom(-20),
  next,
  prev,
  blackout: toggleBlackout,
  clear_text: toggleClear,
  clear_all: clearAll,
  displays: () => openPrefs("displays"),
  layout: () => openLayout(),
  inputs: () => openInputs(),
  listen: () => toggleListening(),
  remote: () => openPrefs("remote"),
  audio_prefs: () => openPrefs("audio"),
  macros: () => openMacros(),
  shortcuts: () => openKeys(),
  prefs: () => openPrefs("general"),
  undo: () => menuUndo(false),
  redo: () => menuUndo(true),
};
const ALWAYS = new Set(["prefs", "displays", "layout", "inputs", "zoom_in", "zoom_out", "undo", "redo"]);

/** Wires this module's controls. Called once from main.ts, in the original order. */
export function initMenu(): void {

  void listen<string>("menu", (e) => {
    if (!ui.editMode || ALWAYS.has(e.payload)) MENU[e.payload]?.();
  });
  // Preferences changes apply immediately.
  void listen<Partial<Theme>>("theme-changed", (e) => {
    lib.theme = { ...lib.theme, ...e.payload };
    persist();
    renderStack();
    if (ui.editMode) refreshEditor();
    push();
  });
  void listen("outputs-changed", () => void refreshOutputs());
  // Drag files onto the window: decks, text, pictures and videos.
  void getCurrentWebview().onDragDropEvent((e) => {
    const p = e.payload;
    if (p.type === "enter" || p.type === "over") document.body.classList.add("dragging");
    else if (p.type === "leave") document.body.classList.remove("dragging");
    else if (p.type === "drop") {
      document.body.classList.remove("dragging");
      if (!ui.editMode) void importPaths(p.paths);
    }
  });
  // Cmd/Ctrl+V outside a text field imports whatever is on the clipboard.
  window.addEventListener("paste", (e) => {
    const t = e.target as HTMLElement;
    if (ui.editMode || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) return;
    e.preventDefault();
    void importClipboard();
  });
}
