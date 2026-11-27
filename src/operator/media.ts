import { uid } from "../shared/store";
import { type Song } from "../shared/types";
import { convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { lib, ui, persist, itemSong, live } from "./state";
import { openPrefs, renderStack } from "./show-view";
import { $, esc, SVG, IMAGE_EXT, VIDEO_EXT, AUDIO_EXT, extOf, baseName, toast, plural, delegate } from "./dom";
import { icon } from "../shared/icons";
import { previewAudio } from "./audio";
import { mediaLayer, showLive, showMedia } from "./media-layer";
import { applySlideMedia } from "./navigation";
import { cameraVideo, camerasSupported, listCameras, type CameraInfo } from "../shared/camera";
import { deviceFor, feedFor, INPUTS_EVENT, INPUTS_STORAGE, kindOf, loadInputs, type FeedSource, type VideoInput } from "../shared/inputs";
import { captureSources, colorBlock, feedImage } from "../shared/live";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { intoMediaFolder } from "./media-folder";
import { setBin } from "./tabs";

// ---------------------------------------------------------------- library: media

// ---- live inputs: cameras and capture cards

/** Closes the live thumbnails of the Live category (each one holds its device or feed open). */
let releaseThumbs: (() => void)[] = [];
export function closeLiveThumbs(): void {
  releaseThumbs.forEach((r) => r());
  releaseThumbs = [];
}

/** What an input shows on this computer now, or why it can't. `null` = still looking. */
type Resolved = { kind: "camera" | "feed" | "web" | "color"; path: string } | { problem: string } | null;

interface Found {
  cams: CameraInfo[] | null;
  feeds: FeedSource[] | null;
}

function resolve(inp: VideoInput, found: Found): Resolved {
  const kind = kindOf(inp);
  if (kind === "web") return inp.deviceId ? { kind: "web", path: inp.deviceId } : { problem: "No address" };
  if (kind === "color") return { kind: "color", path: inp.deviceId || "#000000" };
  if (kind === "camera") {
    if (!found.cams) return null;
    const dev = deviceFor(inp, found.cams);
    return dev ? { kind: "camera", path: dev.deviceId } : { problem: !inp.deviceId && !inp.deviceLabel ? "No device chosen" : "Not connected" };
  }
  if (!found.feeds) return null;
  const src = feedFor(inp, found.feeds);
  return src ? { kind: "feed", path: src.id } : { problem: kind === "window" ? "Window closed" : "Not found" };
}

/**
 * Video Inputs: one tile per input (cameras, screens, windows, NDI, web pages, colours), with a
 * moving thumbnail while it's available, then a tile to add another. Clicking one shows it on the
 * media layer, behind the slides.
 */
async function renderLive(host: HTMLElement): Promise<void> {
  const inputs = loadInputs();
  const found: Found = { cams: null, feeds: null };
  // The tiles show at once; their devices (and the camera prompt, the first time) follow.
  drawLiveTiles(host, inputs, found);
  const kinds = new Set(inputs.map(kindOf));
  const wantFeeds = kinds.has("screen") || kinds.has("window") || kinds.has("ndi");
  const [cams, feeds] = await Promise.all([
    kinds.has("camera") && camerasSupported() ? listCameras() : Promise.resolve([] as CameraInfo[]),
    wantFeeds
      ? captureSources(kinds.has("ndi") ? "all" : kinds.has("window") && kinds.has("screen") ? "all" : kinds.has("window") ? "windows" : "screens").then(
          (s) => [...s.screens, ...s.windows, ...s.ndi],
          () => [] as FeedSource[],
        )
      : Promise.resolve([] as FeedSource[]),
  ]);
  if (ui.mediaFilter !== "live" || $("media-grid").hidden) return;
  drawLiveTiles(host, inputs, { cams, feeds });
}

function drawLiveTiles(host: HTMLElement, inputs: VideoInput[], found: Found): void {
  const onAir = mediaLayer.view ? `${mediaLayer.view.kind}:${mediaLayer.view.path}` : "";
  const resolved = inputs.map((inp) => resolve(inp, found));
  const tiles = inputs.map((inp, n) => {
    const r = resolved[n];
    const ok = !!r && "kind" in r;
    const state = r === null ? "Looking…" : "problem" in r ? r.problem : "";
    const kind = kindOf(inp);
    const where = kind === "camera" ? "choose its device in Preferences ▸ Inputs" : "set it up again in Display ▸ Inputs";
    const web = kind === "web" && ok ? `<span class="live-web">${icon("globe", 18)}<span>${esc(hostOf(inp.deviceId))}</span></span>` : "";
    return `<div class="media-tile live-tile${ok && `${r.kind}:${r.path}` === onAir ? " on-air" : ""}${ok ? "" : " off"}" data-act="cam" data-n="${n}" data-input="${esc(inp.id)}" data-label="${esc(inp.name)}" tabindex="0" role="button" aria-label="Show ${esc(inp.name)}" title="${ok ? "Click to show live behind the slides, or drag onto a slide to show it behind that slide" : `${state}: ${where}`}">
        <div class="pic live-pic">${state ? `<span class="live-state">${esc(state)}</span>` : web}</div>
        <div class="cap">${esc(inp.name)}</div>
      </div>`;
  });
  tiles.push(`<div class="media-tile add-tile" data-act="add-input" tabindex="0" role="button" aria-label="Add an input" title="Add a camera, screen, window, NDI source, web page or colour">
      <div class="pic add-pic">${SVG.plus}</div>
      <div class="cap">Add Input…</div>
    </div>`);
  host.innerHTML = tiles.join("");
  liveTargets = resolved;
  closeLiveThumbs();
  host.querySelectorAll<HTMLElement>(".live-tile:not(.off)").forEach((tile) => {
    const r = resolved[Number(tile.dataset.n)];
    if (!r || !("kind" in r) || r.kind === "web") return;
    const live = r.kind === "camera" ? cameraVideo(r.path) : r.kind === "feed" ? feedImage(r.path, 320) : colorBlock(r.path);
    tile.querySelector(".pic")!.append(live.el);
    releaseThumbs.push(live.release);
  });
}

/** What each drawn tile shows, by its index. */
let liveTargets: Resolved[] = [];

const hostOf = (url: string): string => {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
};

/** Finds what one input shows on this computer right now (its camera, feed, page or colour). */
async function resolveNow(inp: VideoInput): Promise<Resolved> {
  const kind = kindOf(inp);
  const cams = kind === "camera" && camerasSupported() ? await listCameras() : [];
  const feeds =
    kind === "screen" || kind === "window" || kind === "ndi"
      ? await captureSources(kind === "screen" ? "screens" : kind === "window" ? "windows" : "all").then(
          (s) => [...s.screens, ...s.windows, ...s.ndi],
          () => [] as FeedSource[],
        )
      : [];
  return resolve(inp, { cams, feeds });
}

/** Shows a video input (by its id) on the media layer, as a slide that carries one goes live. Returns what it showed. */
export async function showInput(id: string, stillWanted: () => boolean = () => true): Promise<string | null> {
  const inp = loadInputs().find((x) => x.id === id);
  if (!inp) {
    toast("That video input was removed: drop another one on the slide");
    return null;
  }
  const r = await resolveNow(inp);
  if (!r || !("kind" in r)) {
    toast(`“${inp.name}” can't be shown: ${r && "problem" in r ? r.problem : "not found"}`);
    return null;
  }
  if (!stillWanted()) return null;
  showLive(r.kind, r.path, inp.name);
  return r.path;
}

/** Opens the Inputs window (Display ▸ Inputs…). */
export function openInputs(): void {
  void invoke("open_inputs").catch((err: unknown) => {
    console.error("open inputs", err);
    toast("The Inputs window couldn't be opened");
  });
}

export function renderMedia(): void {
  closeLiveThumbs();
  const count = (k: typeof ui.mediaFilter) => (k === "all" ? lib.media.length : lib.media.filter((m) => m.kind === k).length);
  // The list beside the bin (bottom-left): one row per kind, marked while Media is showing.
  const showing = !$("media-grid").hidden;
  const kinds = [
    ["all", "All Media", "layers"],
    ["image", "Images", "image"],
    ["video", "Videos", "film"],
    ["audio", "Audio", "music"],
    ["live", "Video Inputs", "camera"],
  ] as const;
  $("media-cats").innerHTML = kinds
    .map(([k, label, ico]) => {
      const n = k === "live" ? loadInputs().length : count(k);
      const cur = showing && ui.mediaFilter === k;
      return `<button type="button" class="side-row${cur ? " active" : ""}" data-act="cat" data-cat="${k}" aria-current="${cur}">${icon(ico, 14)}<span class="grow">${label}</span><span class="side-count">${n || ""}</span></button>`;
    })
    .join("");
  if (showing) $("bin-name").textContent = kinds.find(([k]) => k === ui.mediaFilter)?.[1] ?? "Media";
  // The grid is drawn when Media is open (setBin redraws it then).
  if (!showing) return;

  const host = $("media-grid");
  if (ui.mediaFilter === "live") {
    void renderLive(host);
    return;
  }
  const items = lib.media.filter((m) => ui.mediaFilter === "all" || m.kind === ui.mediaFilter);
  if (!items.length) {
    host.innerHTML = `<div class="empty" style="grid-column:1/-1">${
      lib.media.length ? "Nothing in this category." : "No media yet. Import files, drop them on the window, or paste an image."
    }</div>`;
    return;
  }
  host.innerHTML = items
    .map((m) => {
      const url = esc(convertFileSrc(m.path));
      const pic =
        m.kind === "image"
          ? `<div class="pic" style="background-image:url(&quot;${url}&quot;)"></div>`
          : m.kind === "audio"
            ? `<div class="pic audio-pic">${icon("music", 22)}</div>`
            : `<div class="pic"><video src="${url}#t=0.1" preload="metadata" muted></video></div>`;
      const action = m.kind === "audio" ? "Play" : "Show";
      const hint =
        m.kind === "audio"
          ? "Click to listen, or drag onto a slide to play it with that slide"
          : m.kind === "image"
            ? "Click to show behind the slides, or drag into a slide"
            : "Click to show behind the slides, or drag onto a slide to play it behind that slide";
      return `<div class="media-tile" data-act="show" data-id="${esc(m.id)}" tabindex="0" role="button" aria-label="${action} ${esc(m.name)}" title="${hint}">
        ${pic}
        <div class="cap">${esc(m.name)}</div>
        <div class="tools">
          <button data-act="media-del" data-id="${esc(m.id)}" title="Remove from library" aria-label="Remove from library">${SVG.x}</button>
        </div>
      </div>`;
    })
    .join("");
}

export async function importMedia(): Promise<void> {
  const picked = await open({ multiple: true, filters: [{ name: "Images, videos and audio", extensions: [...IMAGE_EXT, ...VIDEO_EXT, ...AUDIO_EXT] }] });
  // With a team media folder, the files are copied in first so every computer can find them.
  addMediaPaths(await intoMediaFolder(Array.isArray(picked) ? picked : []));
}

/** Adds image, video and audio files to the media library (skipping duplicates). Returns how many were new. */
export function addMediaPaths(paths: string[], name?: string): number {
  let added = 0;
  for (const path of paths) {
    if (lib.media.some((m) => m.path === path)) continue;
    const ext = extOf(path);
    const kind = VIDEO_EXT.includes(ext) ? "video" : IMAGE_EXT.includes(ext) ? "image" : AUDIO_EXT.includes(ext) ? "audio" : null;
    if (!kind) continue;
    lib.media.push({ id: uid(), kind, path, name: name ?? baseName(path) });
    added++;
  }
  persist();
  renderMedia();
  if (added) toast(`Added ${plural(added, "file")} to Media`);
  return added;
}

/**
 * Media dropped on a playlist slide always ends up inside that slide, never as a playlist item of
 * its own: a sound plays with the slide, and a picture or
 * video goes behind it and the next slides until one has its own (mediaCueAt).
 */
function dropOnSlide(item: number, i: number, id: string): void {
  const song = itemSong(item);
  if (id.startsWith(INPUT_DRAG)) return dropInput(item, i, id.slice(INPUT_DRAG.length), false);
  const m = lib.media.find((x) => x.id === id);
  if (!song || !song.slides[i] || !m) return;
  if (song.kind === "media" || song.kind === "audio") {
    toast("Drop it on a slide of a song, scripture or presentation");
    return;
  }
  if (m.kind === "audio") {
    song.slides[i].audio = { path: m.path, name: m.name };
    persist();
    renderStack();
    toast(`“${m.name}” plays when slide ${i + 1} goes live`);
    return;
  }
  song.slides[i].media = { id: m.id, kind: m.kind, path: m.path, name: m.name };
  persist();
  renderStack();
  toast(`“${m.name}” goes behind slide ${i + 1}${carriedNote(song, i)}`);
  // Already on air at or after that slide: show it now.
  if (live.item === item && live.slide >= i) applySlideMedia();
}

/** " and the next N slides": the slides after `i` that carry its media on. */
function carriedNote(song: Song, i: number): string {
  let carried = 0;
  for (let k = i + 1; k < song.slides.length && !song.slides[k].media; k++) carried++;
  return carried ? ` and the next ${plural(carried, "slide")}` : "";
}

/** Drags from the Video Inputs grid carry this before the input's id. */
const INPUT_DRAG = "input:";

/**
 * A video input dropped on a slide shows behind it and the next slides, like a video; dropped
 * beside the slides (`asNew`), it becomes a new slide at `i`.
 */
function dropInput(item: number, i: number, inputId: string, asNew: boolean): void {
  const song = itemSong(item);
  const inp = loadInputs().find((x) => x.id === inputId);
  if (!song || !inp) return;
  if (song.kind === "media" || song.kind === "audio") {
    toast("Drop it on a slide of a song, scripture or presentation");
    return;
  }
  const media = { kind: "input" as const, path: inp.id, name: inp.name };
  if (asNew) {
    song.slides.splice(i, 0, { id: uid(), label: "Video", text: "", media });
    if (live.item === item && live.slide >= i) live.slide++;
  } else if (song.slides[i]) song.slides[i].media = media;
  else return;
  persist();
  renderStack();
  toast(asNew ? `“${inp.name}” is now slide ${i + 1} of ${song.title}` : `“${inp.name}” goes behind slide ${i + 1}${carriedNote(song, i)}`);
  if (live.item === item && live.slide >= i) applySlideMedia();
}

/** Where a new slide would go in a presentation's slides for a point: before the first card after it. */
function insertIndexAt(pres: HTMLElement, x: number, y: number): number {
  const cards = [...pres.querySelectorAll<HTMLElement>(".slide[data-item]")];
  const k = cards.findIndex((c) => {
    const r = c.getBoundingClientRect();
    return r.top > y || (r.bottom >= y && r.left + r.width / 2 > x);
  });
  return k < 0 ? cards.length : k;
}

/**
 * Media dropped between or after a presentation's slides becomes a new slide in that presentation
 * (never a playlist item of its own): a picture or video behind it, or a sound with it.
 */
function dropNewSlide(item: number, at: number, id: string): void {
  if (id.startsWith(INPUT_DRAG)) return dropInput(item, at, id.slice(INPUT_DRAG.length), true);
  const song = itemSong(item);
  const m = lib.media.find((x) => x.id === id);
  if (!song || !m) return;
  if (song.kind === "media" || song.kind === "audio") {
    toast("Drop it among the slides of a song, scripture or presentation");
    return;
  }
  const label = m.kind === "image" ? "Picture" : m.kind === "video" ? "Video" : "Audio";
  const slide: Song["slides"][number] = { id: uid(), label, text: "" };
  if (m.kind === "video" || m.kind === "image") slide.media = { id: m.id, kind: m.kind, path: m.path, name: m.name };
  if (m.kind === "audio") slide.audio = { path: m.path, name: m.name };
  song.slides.splice(at, 0, slide);
  // The slide on air keeps its place.
  if (live.item === item && live.slide >= at) live.slide++;
  persist();
  renderStack();
  toast(`“${m.name}” is now slide ${at + 1} of ${song.title}`);
}

/**
 * Drag a picture, video or video input from the Media grid onto a slide. Done with pointer events, not HTML
 * drag-and-drop, which doesn't fire inside the window on Windows while file drops are on.
 */
function initMediaDrag(): void {
  const grid = $("media-grid");
  const stack = $("stack");
  let drag: { id: string; name: string; x: number; y: number; ghost?: HTMLElement; over?: HTMLElement; pres?: HTMLElement; at?: number } | null = null;
  // Shows where a new slide would go when media is dropped beside the slides.
  const marker = document.createElement("div");
  marker.className = "slide-new-marker";
  marker.innerHTML = `<div class="thumb">New slide</div>`;
  const placeMarker = (pres: HTMLElement | undefined, at: number): void => {
    const host = pres?.querySelector<HTMLElement>(".pres-slides");
    if (!host) return marker.remove();
    const cards = [...host.querySelectorAll<HTMLElement>(".slide[data-item]")];
    if (cards[at] && marker.nextElementSibling !== cards[at]) host.insertBefore(marker, cards[at]);
    else if (!cards[at] && host.lastElementChild !== marker) host.append(marker);
  };
  let swallowClick = false;

  const end = (drop: boolean): void => {
    const d = drag;
    drag = null;
    if (!d?.ghost) return;
    d.ghost.remove();
    document.body.classList.remove("media-dragging");
    d.over?.classList.remove("drop-target");
    marker.remove();
    // The pointerup also ends in a click on the tile, which would put the media on air.
    swallowClick = true;
    window.setTimeout(() => (swallowClick = false), 0);
    if (drop && !d.over && d.pres && d.at !== undefined) return dropNewSlide(Number(d.pres.id.replace("pres-", "")), d.at, d.id);
    if (!drop || !d.over) return;
    dropOnSlide(Number(d.over.dataset.item), Number(d.over.dataset.i), d.id);
  };

  grid.addEventListener("pointerdown", (e) => {
    const t = e.target as HTMLElement;
    const tile = t.closest<HTMLElement>(".media-tile");
    if (e.button !== 0 || !tile || t.closest("button")) return;
    if (tile.dataset.input) {
      drag = { id: INPUT_DRAG + tile.dataset.input, name: tile.dataset.label ?? "Input", x: e.clientX, y: e.clientY };
      return;
    }
    const m = lib.media.find((x) => x.id === tile.dataset.id);
    if (m) drag = { id: m.id, name: m.name, x: e.clientX, y: e.clientY };
  });
  window.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (!drag.ghost) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      drag.ghost = document.createElement("div");
      drag.ghost.className = "drag-ghost";
      drag.ghost.textContent = `${drag.name} → into a slide, or beside them for a new one`;
      document.body.append(drag.ghost);
      document.body.classList.add("media-dragging");
    }
    e.preventDefault();
    drag.ghost.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 12}px)`;
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const card = hit?.closest<HTMLElement>("#stack .slide[data-item]") ?? undefined;
    if (card !== drag.over) {
      drag.over?.classList.remove("drop-target");
      card?.classList.add("drop-target");
      drag.over = card;
    }
    // Beside a presentation's slides (not on one): a new slide there. Over the marker itself, keep its place.
    const onMarker = !!hit && marker.contains(hit);
    const pres = card ? undefined : onMarker ? drag.pres : (hit?.closest<HTMLElement>("#stack .pres") ?? undefined);
    if (!onMarker) drag.at = pres ? insertIndexAt(pres, e.clientX, e.clientY) : undefined;
    drag.pres = pres;
    placeMarker(pres, drag.at ?? 0);
    // Near the top or bottom edge of the slides: scroll them.
    const r = stack.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right) {
      if (e.clientY < r.top + 36 && e.clientY > r.top - 10) stack.scrollTop -= 14;
      else if (e.clientY > r.bottom - 36 && e.clientY < r.bottom + 10) stack.scrollTop += 14;
    }
  });
  window.addEventListener("pointerup", () => end(true));
  window.addEventListener("pointercancel", () => end(false));
  window.addEventListener("keydown", (e) => e.key === "Escape" && end(false));
  grid.addEventListener(
    "click",
    (e) => {
      if (!swallowClick) return;
      e.stopPropagation();
      e.preventDefault();
    },
    true,
  );
}

const SIZE_KEY = "stagecast.mediaSize";

/** Wires this module's controls. Called once from main.ts, in the original order. */
export function initMedia(): void {
  initMediaDrag();
  // Inputs added, renamed or removed in Preferences ▸ Inputs.
  const inputsChanged = (): void => {
    if (ui.mediaFilter === "live" && !$("media-grid").hidden) renderMedia();
  };
  void listen(INPUTS_EVENT, inputsChanged);
  // "Show" in the Inputs window puts that input on the media layer.
  void listen<{ kind: "camera" | "feed" | "web" | "color"; path: string; label: string }>("show-input", (e) => {
    const { kind, path, label } = e.payload;
    if (!["camera", "feed", "web", "color"].includes(kind) || typeof path !== "string") return;
    showLive(kind, path, String(label || "Input"));
    inputsChanged();
  });
  window.addEventListener("storage", (e) => e.key === INPUTS_STORAGE && inputsChanged());
  navigator.mediaDevices?.addEventListener?.("devicechange", inputsChanged);

  delegate($("media-grid"), "click", (act, el, ev) => {
    if (act === "add-input") {
      openInputs();
      return;
    }
    if (act === "cam") {
      const n = Number(el.dataset.n);
      const r = liveTargets[n];
      if (!r || !("kind" in r)) {
        // Not available: walk to where it's set up (cameras in Preferences, the rest in Inputs).
        if (kindOf(loadInputs()[n] ?? { id: "", name: "", deviceId: "", deviceLabel: "" }) === "camera") openPrefs("inputs:setup");
        else openInputs();
        return;
      }
      showLive(r.kind, r.path, el.dataset.label ?? "Input");
      $("media-grid").querySelectorAll(".live-tile").forEach((t) => t.classList.toggle("on-air", t === el));
      return;
    }
    const item = lib.media.find((m) => m.id === el.dataset.id);
    if (!item) return;
    if (act === "media-del") {
      ev.stopPropagation();
      lib.media = lib.media.filter((m) => m.id !== item.id);
      persist();
      renderMedia();
    } else if (act === "show") {
      // Pictures and videos go on the media layer, under whatever slide is live.
      if (item.kind === "audio") previewAudio(item);
      else showMedia(item);
    }
  });
  $("media-grid").addEventListener("keydown", (e) => {
    const tile = (e.target as HTMLElement).closest<HTMLElement>(".media-tile");
    if (tile && e.target === tile && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      tile.click();
    }
  });
  delegate($("media-cats"), "click", (act, el) => {
    if (act === "cat") {
      ui.mediaFilter = el.dataset.cat as typeof ui.mediaFilter;
      setBin("media");
    }
  });
  // Thumbnail size, remembered on this computer.
  const size = $<HTMLInputElement>("media-size");
  const applySize = (): void => $("media-grid").style.setProperty("--media-min", `${size.value}px`);
  try {
    size.value = localStorage.getItem(SIZE_KEY) ?? size.value;
  } catch {
    /* default size */
  }
  applySize();
  size.addEventListener("input", () => {
    applySize();
    try {
      localStorage.setItem(SIZE_KEY, size.value);
    } catch {
      /* lasts until restart */
    }
  });
}
