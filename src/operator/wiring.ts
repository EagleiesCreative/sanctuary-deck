import { openItemMacroPicker } from "./macros";
import { advanceSeconds } from "../shared/advance";
import { type RemoteCommand } from "../shared/remote";
import { placeFrame, fit, bindTransitionPicker } from "../shared/render";
import { icon } from "../shared/icons";
import { uid, reflowLyrics } from "../shared/store";
import { SECTION_COLORS, type BoxFrame, type SlideAudio, type Theme } from "../shared/types";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { addMediaPaths } from "./media";
import { listen } from "@tauri-apps/api/event";
import { $, PPTX_EXT, TEXT_EXT, IMAGE_EXT, VIDEO_EXT, AUDIO_EXT, delegate, fileTitle, toast } from "./dom";
import { type EdMode, ed, addBox, deleteBox, curSlide, selectBox, boxFrame, setBoxFrame, boxRefs, boxTheme, renderStrip, placeCaretAtEnd, fontSearch, fitCanvas, blankSlide, clone, scopeSlides, edLyrics, MAIN } from "./editor/editor";
import { ui, lib, persist, songOf, openKeys, itemSong, live } from "./state";
import { initReflow } from "./editor/reflow";
import { initObjects, showFrameNumbers } from "./editor/objects";
import { cancelEditor, editSelected, setEdView, openEditor, saveEditor, deleteEditing, refreshEditor, selectSlide, splitSlide, mergeNext, applyStyle, applyBg, pickBackground, lyricsToDraft, renderReflowPreview, insertTag } from "./editor/split";
import { setBin, setModeTabs, setItab } from "./tabs";
import { pickAndImport, importClipboard, pasteImage, importFolder } from "./import-dialog";
import { openPrefs, openLayout, selectItem, renderPlaylist, refreshOutputs, renderStack } from "./show-view";
import { initOutputs } from "./outputs";
import { moveItem, removeItem, addFromLibrary, addSection } from "./playlist";
import { clearMedia } from "./media-layer";
import { applySlideMedia, goLive, next, prev, toggleBlackout, toggleClear, clearAll, clearSlide, clearProps } from "./navigation";
import { renderLibrary } from "./library";
import { importMedia } from "./media";
import { remember, burst, hist, redoEdit, undoEdit } from "./editor/undo";
import { renderFormat, openFontPop, closeFontPop, fp, renderFontList, fontMatches, chooseFont } from "./editor/fonts";
import { toggleStyle, applyPreset, pst, renderPresets, deletePreset, saveNewPreset, updateActivePreset, watchPresetGrid } from "./editor/presets";
import { push, initPreviewPicker } from "./frame";
import { initStream } from "./stream";
import { intoMediaFolderOne } from "./media-folder";

// slide size
const zoom = $<HTMLInputElement>("zoom");
export const applyZoom = (): void => {
  $("stack").style.setProperty("--card", `${zoom.value}px`);
  try {
    localStorage.setItem("stagecast.zoom", zoom.value);
  } catch {
    /* ignore */
  }
};

/** Moving (box edge or grip) and resizing (corner handles), in % of the slide, with centre snapping. */
let drag: { id: string; mode: string; x: number; y: number; fr0: BoxFrame; w: number; h: number; moved: boolean } | null = null;
const endDrag = (): void => {
  if (!drag) return;
  const { id, moved } = drag;
  drag = null;
  $("guide-v").hidden = true;
  $("guide-h").hidden = true;
  if (moved) {
    renderStrip();
    renderFormat();
  } else {
    // A click on a box's empty area starts typing in it.
    const ref = boxRefs.find((r) => r.id === id);
    if (ref?.text) placeCaretAtEnd(ref.text);
  }
};
const prName = $<HTMLInputElement>("pr-name");
const closeNewPreset = (): void => {
  $("pr-new").hidden = true;
  prName.value = "";
};
const commitNewPreset = (): void => {
  const name = prName.value.trim();
  if (!name) {
    prName.focus();
    return;
  }
  closeNewPreset();
  saveNewPreset(name);
};

// lower third
const ltText = $<HTMLInputElement>("lt-text");
const ltSub = $<HTMLInputElement>("lt-sub");
const syncLowerThird = (): void => {
  ui.lowerThird = { ...ui.lowerThird, text: ltText.value, sub: ltSub.value };
  if (ui.lowerThird.visible) push();
};

// stage message
const msgText = $<HTMLInputElement>("msg-text");

/** Wires this module's controls. Called once from main.ts, in the original order. */
export function initWiring(): void {

  // ---------------------------------------------------------------- wiring

  // toolbar
  $("btn-sidebar").addEventListener("click", () => $("app").classList.toggle("no-sidebar"));
  $("bin-up").addEventListener("click", () => $("app").classList.toggle("no-sidebar"));
  initInspectorResize();
  document.querySelectorAll<HTMLElement>(".toolbar [data-mode]").forEach((b) =>
    b.addEventListener("click", async () => {
      const mode = b.dataset.mode as "show" | EdMode;
      if (mode === "show") {
        if (ui.editMode && !(await cancelEditor())) setModeTabs(ed.edView);
      } else if (!ui.editMode) editSelected(mode);
      else setEdView(mode);
    }),
  );
  $("tb-search").addEventListener("click", () => {
    setBin("songs");
    $("search").focus();
  });
  $("tb-bible").addEventListener("click", () => setBin("scripture"));
  $("tb-timers").addEventListener("click", () => setItab("timers"));
  $("tb-messages").addEventListener("click", () => {
    setItab("messages");
    $("msg-text").focus();
  });
  $("tb-audio").addEventListener("click", () => setItab("audio"));
  $("tb-props").addEventListener("click", () => {
    setItab("props");
    $("lt-text").focus();
  });
  $("tb-import").addEventListener("click", () => void pickAndImport("PowerPoint, text, images, video and audio", [...PPTX_EXT, ...TEXT_EXT, ...IMAGE_EXT, ...VIDEO_EXT, ...AUDIO_EXT]));
  initOutputs();
  initStream();
  initPreviewPicker();
  $("btn-prefs").addEventListener("click", () => openPrefs("general"));
  // sidebar playlist
  $("btn-new-section").addEventListener("click", () => addSection());
  delegate($("playlist"), "click", (act, el, ev) => {
    const i = Number(el.dataset.i);
    if (act !== "select") ev.stopPropagation();
    if (act === "select") selectItem(i);
    else if (act === "macro") openItemMacroPicker(i, el);
    else if (act === "up") moveItem(i, i - 1);
    else if (act === "down") moveItem(i, i + 1);
    else if (act === "rename") {
      ui.renaming = i;
      renderPlaylist();
    } else if (act === "color") {
      const header = lib.playlist[i]?.header;
      if (header) {
        const at = SECTION_COLORS.indexOf(header.color as (typeof SECTION_COLORS)[number]);
        header.color = SECTION_COLORS[(at + 1) % SECTION_COLORS.length];
        persist();
        renderPlaylist();
      }
    } else if (act === "remove") void removeItem(i);
  });
  $("playlist").addEventListener("dblclick", (ev) => {
    const li = (ev.target as HTMLElement).closest<HTMLElement>("li[data-i]");
    if (!li || (ev.target as HTMLElement).closest("button, input")) return;
    const i = Number(li.dataset.i);
    if (lib.playlist[i]?.header) {
      ui.renaming = i;
      renderPlaylist();
    } else goLive(i, 0);
  });
  $("playlist").addEventListener("keydown", (e) => {
    const li = (e.target as HTMLElement).closest<HTMLElement>("li[data-i]");
    if (li && e.target === li && e.key === "Enter") goLive(Number(li.dataset.i), 0);
  });
  $<HTMLInputElement>("pl-filter").addEventListener("input", (e) => {
    ui.plFilter = (e.target as HTMLInputElement).value;
    renderPlaylist();
  });
  // stacked slides
  delegate($("stack"), "click", (act, el) => {
    const i = Number(el.dataset.i);
    if (act === "go") goLive(Number(el.dataset.item), i);
    else if (act === "cue-off") {
      const item = Number(el.dataset.item);
      const sl = itemSong(item)?.slides[i];
      if (sl?.media) {
        delete sl.media;
        persist();
        renderStack();
        // On air at or after that slide: show what's in force now (or take it off).
        if (live.item === item && live.slide >= i) applySlideMedia(true);
      }
    }
    else if (act === "pick") selectItem(i, false);
    else if (act === "edit") {
      ui.selected = i;
      editSelected("edit");
    }
  });
  $("stack").addEventListener("keydown", (e) => {
    const card = (e.target as HTMLElement).closest<HTMLElement>(".slide");
    if (card && e.target === card && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      card.click();
    }
  });
  $("btn-new-song").addEventListener("click", () => openEditor(null));
  // library bin
  delegate($("library"), "click", (act, el, ev) => {
    const id = el.dataset.id!;
    if (act === "add") {
      ev.stopPropagation();
      addFromLibrary(id);
    } else if (act === "edit") {
      ev.stopPropagation();
      const song = songOf(id);
      if (song) openEditor(song);
    } else if (act === "pick") {
      ui.librarySel = id;
      renderLibrary();
    }
  });
  $("library").addEventListener("dblclick", (ev) => {
    const li = (ev.target as HTMLElement).closest<HTMLElement>("li[data-id]");
    if (li && !(ev.target as HTMLElement).closest("button")) addFromLibrary(li.dataset.id!);
  });
  $("library").addEventListener("keydown", (e) => {
    const li = (e.target as HTMLElement).closest<HTMLElement>("li[data-id]");
    if (li && e.target === li && e.key === "Enter") addFromLibrary(li.dataset.id!);
  });
  $<HTMLInputElement>("search").addEventListener("input", (e) => {
    ui.query = (e.target as HTMLInputElement).value;
    renderLibrary();
  });
  $("btn-paste-song").addEventListener("click", () => void importClipboard());
  $("btn-import-folder").addEventListener("click", () => void importFolder());
  $("btn-keys").addEventListener("click", openKeys);
  $("btn-layout").addEventListener("click", openLayout);
  $("btn-import-pptx").addEventListener("click", () => void pickAndImport("PowerPoint", PPTX_EXT));
  $("btn-import-media").addEventListener("click", () => void importMedia());
  $("btn-paste-image").addEventListener("click", async () => {
    if (!(await pasteImage())) toast("There's no image on the clipboard");
  });
  // inspector
  $("btn-next").addEventListener("click", next);
  $("btn-prev").addEventListener("click", prev);
  $("btn-blackout").addEventListener("click", toggleBlackout);
  $("btn-clear").addEventListener("click", toggleClear);
  $("clr-all").addEventListener("click", clearAll);
  $("clr-slide").addEventListener("click", clearSlide);
  $("clr-props").addEventListener("click", clearProps);
  $("clr-media").addEventListener("click", clearMedia);
  document.querySelectorAll<HTMLElement>(".clr-b[data-icon]").forEach((b) => (b.innerHTML = icon(b.dataset.icon ?? "", 15)));
  // Same setting as Preferences ▸ Displays ▸ Transitions; each change sent to the screens reads it.
  bindTransitionPicker($<HTMLSelectElement>("clr-transition"), $<HTMLInputElement>("clr-trans-secs"));
  try {
    const saved = localStorage.getItem("stagecast.zoom");
    if (saved) zoom.value = saved;
  } catch {
    /* storage unavailable: keep default */
  }
  zoom.addEventListener("input", applyZoom);
  // editor
  $("ed-cancel").addEventListener("click", () => void cancelEditor());
  $("ed-save").addEventListener("click", saveEditor);
  $("ed-delete").addEventListener("click", () => void deleteEditing());
  $<HTMLInputElement>("ed-title").addEventListener("input", (e) => (ed.draft.title = (e.target as HTMLInputElement).value));
  $<HTMLInputElement>("ed-author").addEventListener("input", (e) => (ed.draft.author = (e.target as HTMLInputElement).value));
  // Edit view: text boxes (typing is wired per box in buildCanvasBoxes)
  $("bx-add").addEventListener("click", addBox);
  initObjects();
  $("bx-del").addEventListener("click", deleteBox);
  $("bx-reset").addEventListener("click", () => {
    const sl = curSlide();
    if (!sl?.frame) return;
    remember();
    delete sl.frame;
    refreshEditor();
  });
  $("ed-boxes").addEventListener("pointerdown", (e) => {
    const target = e.target as HTMLElement;
    const boxEl = target.closest<HTMLElement>(".ed-box");
    if (!boxEl || e.button !== 0) return;
    const handle = target.closest<HTMLElement>("[data-handle]");
    const id = boxEl.dataset.box!;
    if (!handle && target.closest(".ed-text") && document.activeElement === target.closest(".ed-text")) {
      // Pressing on the words edits them (and makes this the box the format panel changes).
      if (ed.selBox !== id) selectBox(id, false);
      return;
    }
    e.preventDefault();
    if (ed.selBox !== id) selectBox(id, false);
    const rect = $("ed-canvas").getBoundingClientRect();
    drag = { id, mode: handle?.dataset.handle ?? "move", x: e.clientX, y: e.clientY, fr0: { ...boxFrame(id) }, w: rect.width, h: rect.height, moved: false };
    boxEl.setPointerCapture(e.pointerId);
  });
  $("ed-boxes").addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (!drag.moved) {
      if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) < 3) return;
      drag.moved = true;
      remember();
    }
    const dx = ((e.clientX - drag.x) / drag.w) * 100;
    const dy = ((e.clientY - drag.y) / drag.h) * 100;
    const f = { ...drag.fr0 };
    const MIN = 5;
    let snapV = false;
    let snapH = false;
    if (drag.mode === "move") {
      f.x = Math.min(100 - f.w, Math.max(0, f.x + dx));
      f.y = Math.min(100 - f.h, Math.max(0, f.y + dy));
      if (Math.abs(f.x + f.w / 2 - 50) < 1.2) {
        f.x = 50 - f.w / 2;
        snapV = true;
      }
      if (Math.abs(f.y + f.h / 2 - 50) < 1.8) {
        f.y = 50 - f.h / 2;
        snapH = true;
      }
    } else {
      if (drag.mode.includes("w")) {
        const nx = Math.min(f.x + f.w - MIN, Math.max(0, f.x + dx));
        f.w += f.x - nx;
        f.x = nx;
      }
      if (drag.mode.includes("e")) f.w = Math.min(100 - f.x, Math.max(MIN, f.w + dx));
      if (drag.mode.includes("n")) {
        const ny = Math.min(f.y + f.h - MIN, Math.max(0, f.y + dy));
        f.h += f.y - ny;
        f.y = ny;
      }
      if (drag.mode.includes("s")) f.h = Math.min(100 - f.y, Math.max(MIN, f.h + dy));
      // Keep the shape (lock in the Shape panel, or Shift): the height follows the width, in screen terms.
      if ((ed.lockAspect || e.shiftKey) && drag.fr0.w > 0 && drag.fr0.h > 0) {
        const ratio = drag.fr0.h / drag.fr0.w;
        if (drag.mode === "n" || drag.mode === "s") {
          const nw = f.h / ratio;
          if (drag.mode === "n" || drag.mode === "s") f.x = drag.fr0.x + (drag.fr0.w - nw) / 2;
          f.w = nw;
        } else {
          const nh = f.w * ratio;
          if (drag.mode.includes("n")) f.y = drag.fr0.y + drag.fr0.h - nh;
          f.h = nh;
        }
      }
    }
    const r1 = (n: number): number => Math.round(n * 10) / 10;
    const fr: BoxFrame = { x: r1(f.x), y: r1(f.y), w: r1(f.w), h: r1(f.h) };
    setBoxFrame(drag.id, fr);
    const ref = boxRefs.find((r) => r.id === drag!.id);
    if (ref) {
      placeFrame(ref.el, fr);
      if (ref.text) fit(ref.el, ref.text, boxTheme(ref.id).size);
    }
    showFrameNumbers(fr);
    $("guide-v").hidden = !snapV;
    $("guide-h").hidden = !snapH;
  });
  $("ed-boxes").addEventListener("pointerup", endDrag);
  $("ed-boxes").addEventListener("pointercancel", endDrag);
  // font picker
  $("ed-font-btn").addEventListener("click", () => ($("font-pop").hidden ? openFontPop() : closeFontPop()));
  fontSearch.addEventListener("input", () => {
    fp.fontActive = 0;
    renderFontList();
  });
  fontSearch.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      fp.fontActive = Math.max(0, Math.min(fontMatches.length - 1, fp.fontActive + (e.key === "ArrowDown" ? 1 : -1)));
      renderFontList();
      $("font-list").querySelector(".act")?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      const name = fontMatches[fp.fontActive];
      if (name) chooseFont(name);
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeFontPop();
      $("ed-font-btn").focus();
    }
  });
  $("font-list").addEventListener("click", (e) => {
    const li = (e.target as HTMLElement).closest<HTMLElement>("li[data-font]");
    if (li) chooseFont(li.dataset.font!);
  });
  document.addEventListener("pointerdown", (e) => {
    if (!$("font-pop").hidden && !(e.target as HTMLElement).closest("#font-pick")) closeFontPop();
  });
  window.addEventListener("resize", () => {
    if (ui.editMode && ed.edView === "edit") fitCanvas();
  });
  delegate($("ed-strip"), "click", (act, el, ev) => {
    if (act !== "pick-slide") return;
    const m = ev as MouseEvent;
    selectSlide(Number(el.dataset.i), true, m.shiftKey ? "range" : m.metaKey || m.ctrlKey ? "toggle" : "one");
  });
  $("ed-strip").addEventListener("keydown", (e) => {
    const item = (e.target as HTMLElement).closest<HTMLElement>(".strip-item");
    if (!item) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      selectSlide(ed.cur + (e.key === "ArrowDown" ? 1 : -1), false, e.shiftKey ? "range" : "one");
      document.querySelector<HTMLElement>(`#ed-strip [data-i="${ed.cur}"]`)?.focus();
    } else if (e.key === "Enter") {
      e.preventDefault();
      selectSlide(Number(item.dataset.i));
    }
  });
  $("sl-add").addEventListener("click", () => {
    remember();
    const base = curSlide();
    const slide = blankSlide(base?.label ?? "Slide 1");
    if (base?.presetId) slide.presetId = base.presetId;
    if (base?.style) slide.style = clone(base.style);
    ed.draft.slides.splice(ed.cur + 1, 0, slide);
    selectSlide(ed.cur + 1);
  });
  $("sl-dup").addEventListener("click", () => {
    const sl = curSlide();
    if (!sl) return;
    remember();
    ed.draft.slides.splice(ed.cur + 1, 0, { ...clone(sl), id: uid() });
    selectSlide(ed.cur + 1);
  });
  $("sl-del").addEventListener("click", () => {
    remember();
    if (ed.draft.slides.length <= 1) {
      ed.draft.slides[0] = blankSlide(ed.draft.slides[0]?.label);
      selectSlide(0);
      return;
    }
    ed.draft.slides.splice(ed.cur, 1);
    selectSlide(Math.min(ed.cur, ed.draft.slides.length - 1));
  });
  for (const [id, dir] of [
    ["sl-up", -1],
    ["sl-down", 1],
  ] as const) {
    $(id).addEventListener("click", () => {
      const j = ed.cur + dir;
      if (j < 0 || j >= ed.draft.slides.length) return;
      remember();
      [ed.draft.slides[ed.cur], ed.draft.slides[j]] = [ed.draft.slides[j], ed.draft.slides[ed.cur]];
      selectSlide(j, false);
    });
  }
  $("sl-split").addEventListener("click", splitSlide);
  $("sl-merge").addEventListener("click", mergeNext);
  $<HTMLInputElement>("ed-group").addEventListener("beforeinput", burst);
  $<HTMLInputElement>("ed-group").addEventListener("input", (e) => {
    const sl = curSlide();
    if (!sl) return;
    sl.label = (e.target as HTMLInputElement).value;
    renderStrip();
  });
  // format panel
  document.querySelectorAll<HTMLElement>("#editor-view [data-scope]").forEach((b) =>
    b.addEventListener("click", () => {
      ed.scope = b.dataset.scope as typeof ed.scope;
      renderFormat();
    }),
  );
  $<HTMLInputElement>("ed-size").addEventListener("input", (e) => {
    const n = Number((e.target as HTMLInputElement).value);
    if (n >= 2 && n <= 40) {
      burst();
      applyStyle({ size: n });
    }
  });
  $<HTMLInputElement>("ed-color").addEventListener("input", (e) => {
    burst();
    applyStyle({ color: (e.target as HTMLInputElement).value });
  });
  $<HTMLInputElement>("ed-shadow").addEventListener("change", (e) => {
    remember();
    applyStyle({ shadow: (e.target as HTMLInputElement).checked });
  });
  $("ed-bold").addEventListener("click", () => toggleStyle("bold"));
  $("ed-italic").addEventListener("click", () => toggleStyle("italic"));
  $("ed-upper").addEventListener("click", () => toggleStyle("upper"));
  document.querySelectorAll<HTMLElement>("#editor-view [data-align]").forEach((b) =>
    b.addEventListener("click", () => {
      remember();
      applyStyle({ align: b.dataset.align as Theme["align"] });
    }),
  );
  document.querySelectorAll<HTMLElement>("#editor-view [data-valign]").forEach((b) =>
    b.addEventListener("click", () => {
      remember();
      applyStyle({ valign: b.dataset.valign as Theme["valign"] });
    }),
  );
  $<HTMLInputElement>("ed-lh").addEventListener("input", (e) => {
    burst();
    applyStyle({ lineHeight: Number((e.target as HTMLInputElement).value) });
  });
  $<HTMLInputElement>("ed-tr").addEventListener("input", (e) => {
    burst();
    applyStyle({ tracking: Number((e.target as HTMLInputElement).value) });
  });
  $<HTMLInputElement>("ed-outline").addEventListener("input", (e) => {
    const n = Number((e.target as HTMLInputElement).value);
    if (n >= 0 && n <= 2) {
      burst();
      applyStyle({ outline: n });
    }
  });
  $<HTMLInputElement>("ed-outline-color").addEventListener("input", (e) => {
    burst();
    applyStyle({ outlineColor: (e.target as HTMLInputElement).value });
  });
  $<HTMLInputElement>("ed-bg-color").addEventListener("input", (e) => {
    burst();
    applyBg({ kind: "color", value: (e.target as HTMLInputElement).value });
  });
  // Slide audio belongs to the slide being edited.
  const setSlideAudio = (change: (a: SlideAudio | undefined) => SlideAudio | undefined) => {
    const sl = curSlide();
    if (!sl) return;
    remember();
    const next = change(sl.audio);
    if (next) sl.audio = next;
    else delete sl.audio;
    refreshEditor();
    renderStrip();
  };
  $("ed-audio-pick").addEventListener("click", async () => {
    const chosen = await openDialog({ multiple: false, filters: [{ name: "Audio", extensions: AUDIO_EXT }] });
    if (typeof chosen !== "string") return;
    const picked = await intoMediaFolderOne(chosen);
    addMediaPaths([picked]);
    setSlideAudio((a) => ({ ...(a ?? {}), path: picked, name: fileTitle(picked) }));
  });
  $("ed-audio-clear").addEventListener("click", () => setSlideAudio(() => undefined));
  $("ed-audio-fade").addEventListener("change", (e) =>
    setSlideAudio((a) => a && { ...a, fadeMusic: (e.target as HTMLInputElement).checked }),
  );
  $("ed-audio-loop").addEventListener("change", (e) => setSlideAudio((a) => a && { ...a, loop: (e.target as HTMLInputElement).checked }));
  // Auto-advance belongs to the whole presentation.
  const setAdvance = () => {
    remember();
    const seconds = advanceSeconds($<HTMLInputElement>("ed-adv-s").value);
    ed.draft.advance = seconds ? { seconds, loop: $<HTMLInputElement>("ed-adv-loop").checked } : undefined;
    refreshEditor();
  };
  $("ed-adv-s").addEventListener("change", setAdvance);
  $("ed-adv-loop").addEventListener("change", setAdvance);
  $("ed-bg-none").addEventListener("click", () => {
    remember();
    applyBg({ kind: "transparent" });
  });
  $("ed-bg-image").addEventListener("click", () => void pickBackground("image"));
  $("ed-bg-video").addEventListener("click", () => void pickBackground("video"));
  $("ed-reset").addEventListener("click", () => {
    if (!curSlide()) return;
    remember();
    for (const s of scopeSlides()) {
      delete s.style;
      delete s.bg;
      delete s.presetId;
    }
    refreshEditor();
  });
  // presets
  delegate($("pr-grid"), "click", (act, el) => {
    const id = el.dataset.id!;
    if (act === "pr-apply") applyPreset(id);
    else if (act === "pr-rename") {
      pst.renamingPreset = id;
      renderPresets();
    } else if (act === "pr-delete") void deletePreset(id);
  });
  $("pr-grid").addEventListener("keydown", (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (el && e.target === el && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      el.click();
    }
  });
  $("pr-save").addEventListener("click", () => {
    $("pr-new").hidden = false;
    prName.value = `${ed.draft.title.trim() || "My"} style`;
    prName.focus();
    prName.select();
  });
  $("pr-new-save").addEventListener("click", commitNewPreset);
  prName.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      commitNewPreset();
    } else if (e.key === "Escape") closeNewPreset();
  });
  $("pr-update").addEventListener("click", updateActivePreset);
  watchPresetGrid();
  // Reflow view
  initReflow();
  document.querySelectorAll<HTMLElement>(".tag[data-tag]").forEach((b) => b.addEventListener("click", () => insertTag(b.dataset.tag!)));
  $("ed-reflow").addEventListener("click", () => {
    edLyrics.value = reflowLyrics(edLyrics.value, Number($<HTMLInputElement>("ed-lines").value) || 2);
    lyricsToDraft();
    renderReflowPreview();
  });
  ltText.addEventListener("input", syncLowerThird);
  ltSub.addEventListener("input", syncLowerThird);
  $("lt-toggle").addEventListener("click", () => {
    ui.lowerThird = { text: ltText.value, sub: ltSub.value, visible: !ui.lowerThird.visible };
    push();
  });
  $("msg-send").addEventListener("click", () => {
    ui.message = msgText.value.trim();
    push();
    if (ui.message) toast("Message sent to the stage display");
  });
  msgText.addEventListener("keydown", (e) => {
    if (e.key === "Enter") $("msg-send").click();
  });
  $("msg-clear").addEventListener("click", () => {
    ui.message = "";
    msgText.value = "";
    push();
  });
  // keyboard
  window.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    const mod = e.metaKey || e.ctrlKey;
    if (ui.editMode) {
      const inField = ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName);
      const k = e.key.toLowerCase();
      if (e.key === "Escape") void cancelEditor();
      else if (mod && e.key === "Enter") saveEditor();
      else if (ed.edView === "edit" && !inField) {
        if (mod && k === "z") {
          e.preventDefault();
          hist.lastUndoAt = Date.now();
          if (e.shiftKey) redoEdit();
          else undoEdit();
        } else if (mod && k === "y") {
          e.preventDefault();
          hist.lastUndoAt = Date.now();
          redoEdit();
        } else if (mod && k === "b") {
          e.preventDefault();
          toggleStyle("bold");
        } else if (mod && k === "i") {
          e.preventDefault();
          toggleStyle("italic");
        } else if (e.altKey && e.key === "Enter") {
          e.preventDefault();
          splitSlide();
        } else if ((e.key === "Delete" || e.key === "Backspace") && ed.selBox !== MAIN && !t.isContentEditable) {
          e.preventDefault();
          deleteBox();
        } else if (e.key === "PageDown") {
          e.preventDefault();
          selectSlide(ed.cur + 1);
        } else if (e.key === "PageUp") {
          e.preventDefault();
          selectSlide(ed.cur - 1);
        }
      }
      return;
    }
    if (["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) return;
    // A focused button or slide card handles Space itself; don't also advance.
    if (e.key === " " && t.closest("button, [role=button]")) return;
    if (e.key === "?") {
      e.preventDefault();
      openKeys();
      return;
    }
    if (mod) return;
    switch (e.key) {
      case "ArrowRight":
      case "ArrowDown":
      case "PageDown":
      case " ":
        e.preventDefault();
        next();
        break;
      case "ArrowLeft":
      case "ArrowUp":
      case "PageUp":
        e.preventDefault();
        prev();
        break;
      case "b":
      case "B":
        toggleBlackout();
        break;
      case "c":
      case "C":
        toggleClear();
        break;
    }
  });
  // A newly opened output window asks for the current frame once it's listening.
  void listen("output-ready", () => push());
  // Commands from the phone remote (already checked by the backend against a fixed list).
  void listen<string>("remote", (e) => {
    if (!ui.booted) return;
    let c: RemoteCommand;
    try {
      c = JSON.parse(e.payload) as RemoteCommand;
    } catch {
      return;
    }
    if (ui.editMode) {
      toast("Phone remote ignored while editing");
      return;
    }
    if (c.cmd === "next") next();
    else if (c.cmd === "prev") prev();
    else if (c.cmd === "clear") clearSlide();
    else if (c.cmd === "blackout") toggleBlackout();
    else if (c.cmd === "go") goLive(c.item, c.slide);
  });
  window.addEventListener("focus", () => void refreshOutputs());
}

// ---------------------------------------------------------------- right column size

const INSP_STORAGE = "stagecast.inspectorWidth";
const LIVE_STORAGE = "stagecast.previewHeight";
const INSP_DEFAULT = 312;
/** Narrow enough for small screens, wide enough that the countdown row still fits. */
const INSP_MIN = 300;
const INSP_MAX = 560;
/** The slides in the middle always keep at least this much room. */
const CENTRE_MIN = 560;
/** Room the tabs and panels below the preview always keep. */
const PANELS_MIN = 220;

/** The widths and heights asked for; what's shown is these, limited to what fits the window now. */
let wantWidth = INSP_DEFAULT;
let wantLive = 0; // 0 = just the preview's own height

function readNum(key: string): number {
  try {
    return Number(localStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
}
function saveNum(key: string, n: number): void {
  try {
    localStorage.setItem(key, String(n));
  } catch {
    /* storage unavailable */
  }
}

function maxInspector(): number {
  const side = $("app").classList.contains("no-sidebar") || $("app").classList.contains("editing") ? 0 : 232;
  return Math.max(INSP_MIN, Math.min(INSP_MAX, window.innerWidth - side - CENTRE_MIN));
}

/** Applies the column width and the preview height, each kept within what fits. */
function layoutInspector(): void {
  const w = Math.round(Math.min(maxInspector(), Math.max(INSP_MIN, wantWidth)));
  $("app").style.setProperty("--insp-w", `${w}px`);
  const grip = $("insp-resize");
  grip.setAttribute("aria-valuemin", String(INSP_MIN));
  grip.setAttribute("aria-valuemax", String(maxInspector()));
  grip.setAttribute("aria-valuenow", String(w));
  // The preview always fills the column's width at 16:9. The line below it only adds room around
  // it (the picture stays centred, the Clear strip grows), up to what the panels can spare.
  const natural = Math.floor(((w - 24 - 32) * 9) / 16);
  const room = window.innerHeight - 68 - 24 - 40 - PANELS_MIN;
  const maxLive = Math.max(natural, room);
  const h = Math.round(Math.min(maxLive, Math.max(natural, wantLive)));
  const area = $("live-area");
  const split = $("insp-split");
  split.setAttribute("aria-valuemin", String(natural));
  split.setAttribute("aria-valuemax", String(maxLive));
  split.setAttribute("aria-valuenow", String(h));
  area.classList.toggle("sized", h > natural);
  area.style.setProperty("--live-h", `${h}px`);
}

/** Pointer drag on a grip: calls `at` with each position, then `done` once let go. */
function dragGrip(grip: HTMLElement, e: PointerEvent, at: (ev: PointerEvent) => void, done: () => void): void {
  e.preventDefault();
  grip.setPointerCapture(e.pointerId);
  grip.classList.add("dragging");
  const move = (ev: PointerEvent): void => at(ev);
  const up = (ev: PointerEvent): void => {
    at(ev);
    grip.classList.remove("dragging");
    grip.removeEventListener("pointermove", move);
    grip.removeEventListener("pointerup", up);
    done();
  };
  grip.addEventListener("pointermove", move);
  grip.addEventListener("pointerup", up);
}

/**
 * Drag the right column's left edge to make it wider or narrower, and the line above the panel
 * tabs to give the preview area or the panels more room. Arrow keys work on both; double-click resets.
 */
function initInspectorResize(): void {
  wantWidth = readNum(INSP_STORAGE) || INSP_DEFAULT;
  wantLive = readNum(LIVE_STORAGE);
  const edge = $("insp-resize");
  const split = $("insp-split");
  // Widening past the limit and letting go keeps what was shown, not what was asked for.
  const shownWidth = (): number => Number(edge.getAttribute("aria-valuenow")) || INSP_DEFAULT;
  const shownLive = (): number => Number(split.getAttribute("aria-valuenow")) || 0;
  edge.addEventListener("pointerdown", (e) =>
    dragGrip(
      edge,
      e,
      (ev) => {
        wantWidth = window.innerWidth - ev.clientX;
        layoutInspector();
      },
      () => {
        wantWidth = shownWidth();
        saveNum(INSP_STORAGE, wantWidth);
      },
    ),
  );
  edge.addEventListener("dblclick", () => {
    wantWidth = INSP_DEFAULT;
    saveNum(INSP_STORAGE, wantWidth);
    layoutInspector();
  });
  edge.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    wantWidth = shownWidth() + (e.key === "ArrowLeft" ? 16 : -16);
    layoutInspector();
    wantWidth = shownWidth();
    saveNum(INSP_STORAGE, wantWidth);
  });
  split.addEventListener("pointerdown", (e) => {
    const top = $("live-area").getBoundingClientRect().top;
    dragGrip(
      split,
      e,
      (ev) => {
        wantLive = ev.clientY - top - 8;
        layoutInspector();
      },
      () => {
        wantLive = shownLive();
        saveNum(LIVE_STORAGE, wantLive);
      },
    );
  });
  split.addEventListener("dblclick", () => {
    wantLive = 0;
    saveNum(LIVE_STORAGE, 0);
    layoutInspector();
  });
  split.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    wantLive = shownLive() + (e.key === "ArrowDown" ? 12 : -12);
    layoutInspector();
    wantLive = shownLive();
    saveNum(LIVE_STORAGE, wantLive);
  });
  window.addEventListener("resize", layoutInspector);
  // Hiding the sidebar or opening the editor changes the room in the middle.
  new MutationObserver(layoutInspector).observe($("app"), { attributes: true, attributeFilter: ["class"] });
  layoutInspector();
}
