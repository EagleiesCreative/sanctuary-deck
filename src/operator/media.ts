import { uid } from "../shared/store";
import { type Song } from "../shared/types";
import { convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { lib, ui, persist, itemSong, live, liveOnShown, localPath } from "./state";
import { mediaCueAt } from "../shared/store";
import { openPrefs, renderStack } from "./show-view";
import { $, esc, SVG, IMAGE_EXT, VIDEO_EXT, AUDIO_EXT, extOf, baseName, toast, plural, delegate } from "./dom";
import { icon } from "../shared/icons";
import { previewAudio } from "./audio";
import { dropPicture } from "./slide-pictures";
import { mediaLayer, showCamera, showMedia } from "./media-layer";
import { cameraVideo, camerasSupported, listCameras, type CameraInfo } from "../shared/camera";
import { deviceFor, INPUTS_EVENT, INPUTS_STORAGE, loadInputs, type VideoInput } from "../shared/inputs";
import { listen } from "@tauri-apps/api/event";
import { intoMediaFolder } from "./media-folder";

// ---------------------------------------------------------------- library: media

// ---- live inputs: cameras and capture cards

/** Closes the live thumbnails of the Live category (each one holds its device open). */
let releaseThumbs: (() => void)[] = [];
export function closeLiveThumbs(): void {
  releaseThumbs.forEach((r) => r());
  releaseThumbs = [];
}

/**
 * Video Inputs: one tile per input named in Preferences ▸ Inputs, with a moving thumbnail while its
 * device is plugged in, then a tile to add another. Clicking an input shows it on the media layer.
 */
async function renderLive(host: HTMLElement): Promise<void> {
  const inputs = loadInputs();
  // The tiles show at once; their devices (and the camera prompt, the first time) follow.
  drawLiveTiles(host, inputs, null);
  if (!inputs.length || !camerasSupported()) return;
  const cams = await listCameras();
  if (ui.mediaFilter !== "live" || $("media-grid").hidden) return;
  drawLiveTiles(host, inputs, cams);
}

/** `cams` null = still looking for the devices. */
function drawLiveTiles(host: HTMLElement, inputs: VideoInput[], cams: CameraInfo[] | null): void {
  const onAir = mediaLayer.view?.kind === "camera" ? mediaLayer.view.path : "";
  const tiles = inputs.map((inp) => {
    const dev = cams ? deviceFor(inp, cams) : undefined;
    const state = dev ? "" : !inp.deviceId && !inp.deviceLabel ? "No device chosen" : cams ? "Not connected" : "Looking…";
    return `<div class="media-tile live-tile${dev && dev.deviceId === onAir ? " on-air" : ""}${dev ? "" : " off"}" data-act="cam" data-cam="${esc(dev?.deviceId ?? "")}" data-label="${esc(inp.name)}" tabindex="0" role="button" aria-label="Show ${esc(inp.name)}" title="${dev ? "Click to show live behind the slides (media layer)" : `${state}: choose its device in Preferences ▸ Inputs`}">
        <div class="pic live-pic">${state ? `<span class="live-state">${state}</span>` : ""}</div>
        <div class="cap">${esc(inp.name)}</div>
      </div>`;
  });
  tiles.push(`<div class="media-tile add-tile" data-act="add-input" tabindex="0" role="button" aria-label="Add a video input" title="Set up a camera or capture card">
      <div class="pic add-pic">${SVG.plus}</div>
      <div class="cap">Add Video Input</div>
    </div>`);
  host.innerHTML = tiles.join("");
  closeLiveThumbs();
  host.querySelectorAll<HTMLElement>(".live-tile:not(.off)").forEach((tile) => {
    const cam = cameraVideo(tile.dataset.cam!);
    tile.querySelector(".pic")!.append(cam.el);
    releaseThumbs.push(cam.release);
  });
}

export function renderMedia(): void {
  closeLiveThumbs();
  const count = (k: typeof ui.mediaFilter) => (k === "all" ? lib.media.length : lib.media.filter((m) => m.kind === k).length);
  $("count-media").textContent = lib.media.length ? String(lib.media.length) : "";
  $("media-cats").innerHTML = (
    [
      ["all", "All"],
      ["image", "Images"],
      ["video", "Videos"],
      ["audio", "Audio"],
      ["live", "Video Inputs"],
    ] as const
  )
    .map(([k, label]) => `<button data-act="cat" data-cat="${k}" aria-selected="${ui.mediaFilter === k}">${label}${k === "live" ? "" : ` ${count(k)}`}</button>`)
    .join("");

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
 * its own: a picture is placed in the slide where it was dropped (slide-pictures.ts), a sound plays
 * with the slide, and a video plays behind it and the next slides (mediaCueAt).
 */
function dropOnSlide(item: number, i: number, id: string, at: { x: number; y: number } | null): void {
  const song = itemSong(item);
  const m = lib.media.find((x) => x.id === id);
  if (!song || !song.slides[i] || !m) return;
  if (song.kind === "media" || song.kind === "audio") {
    toast("Drop it on a slide of a song, scripture or presentation");
    return;
  }
  if (m.kind === "image") {
    void dropPicture(item, i, m, at ?? { x: 50, y: 50 });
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
  let carried = 0;
  for (let k = i + 1; k < song.slides.length && !song.slides[k].media; k++) carried++;
  toast(`“${m.name}” goes behind slide ${i + 1}${carried ? ` and the next ${plural(carried, "slide")}` : ""}`);
  // Already on air at or after that slide: show it now.
  if (live.item === item && liveOnShown() && mediaCueAt(song, live.slide)?.from === i) showMedia({ ...m, path: localPath(m.path) });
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
 * (never a playlist item of its own): a picture inside it, a video behind it, or a sound with it.
 */
function dropNewSlide(item: number, at: number, id: string): void {
  const song = itemSong(item);
  const m = lib.media.find((x) => x.id === id);
  if (!song || !m) return;
  if (song.kind === "media" || song.kind === "audio") {
    toast("Drop it among the slides of a song, scripture or presentation");
    return;
  }
  const label = m.kind === "image" ? "Picture" : m.kind === "video" ? "Video" : "Audio";
  const slide: Song["slides"][number] = { id: uid(), label, text: "" };
  if (m.kind === "video") slide.media = { id: m.id, kind: "video", path: m.path, name: m.name };
  if (m.kind === "audio") slide.audio = { path: m.path, name: m.name };
  song.slides.splice(at, 0, slide);
  // The slide on air keeps its place.
  if (live.item === item && live.slide >= at) live.slide++;
  if (m.kind === "image") {
    void dropPicture(item, at, m, "fit");
    return;
  }
  persist();
  renderStack();
  toast(`“${m.name}” is now slide ${at + 1} of ${song.title}`);
}

/**
 * Drag a picture or video from the Media grid onto a slide. Done with pointer events, not HTML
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

  const end = (drop: boolean, e?: PointerEvent): void => {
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
    // Where on the slide it was dropped, in % of the slide.
    const r = d.over.querySelector(".thumb")?.getBoundingClientRect();
    const at = e && r && r.width ? { x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 } : null;
    dropOnSlide(Number(d.over.dataset.item), Number(d.over.dataset.i), d.id, at);
  };

  grid.addEventListener("pointerdown", (e) => {
    const t = e.target as HTMLElement;
    const tile = t.closest<HTMLElement>(".media-tile");
    if (e.button !== 0 || !tile || t.closest("button")) return;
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
  window.addEventListener("pointerup", (e) => end(true, e));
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

/** Wires this module's controls. Called once from main.ts, in the original order. */
export function initMedia(): void {
  initMediaDrag();
  // Inputs added, renamed or removed in Preferences ▸ Inputs.
  const inputsChanged = (): void => {
    if (ui.mediaFilter === "live" && !$("media-grid").hidden) renderMedia();
  };
  void listen(INPUTS_EVENT, inputsChanged);
  window.addEventListener("storage", (e) => e.key === INPUTS_STORAGE && inputsChanged());
  navigator.mediaDevices?.addEventListener?.("devicechange", inputsChanged);

  delegate($("media-grid"), "click", (act, el, ev) => {
    if (act === "add-input") {
      openPrefs("inputs:setup");
      return;
    }
    if (act === "cam") {
      if (!el.dataset.cam) {
        openPrefs("inputs:setup");
        return;
      }
      showCamera(el.dataset.cam, el.dataset.label ?? "Camera");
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
      renderMedia();
    }
  });
}
