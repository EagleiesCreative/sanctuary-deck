import { uid } from "../shared/store";
import { type MediaItem, type Song } from "../shared/types";
import { convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { lib, ui, persist, songOf, itemSong, live, liveOnShown, localPath } from "./state";
import { mediaCueAt } from "../shared/store";
import { renderStack } from "./show-view";
import { $, esc, SVG, IMAGE_EXT, VIDEO_EXT, AUDIO_EXT, extOf, baseName, toast, plural, delegate } from "./dom";
import { icon } from "../shared/icons";
import { previewAudio } from "./audio";
import { addToPlaylist } from "./playlist";
import { showMedia } from "./media-layer";
import { intoMediaFolder } from "./media-folder";

// ---------------------------------------------------------------- library: media

export function renderMedia(): void {
  const count = (k: typeof ui.mediaFilter) => (k === "all" ? lib.media.length : lib.media.filter((m) => m.kind === k).length);
  $("count-media").textContent = lib.media.length ? String(lib.media.length) : "";
  $("media-cats").innerHTML = (
    [
      ["all", "All"],
      ["image", "Images"],
      ["video", "Videos"],
      ["audio", "Audio"],
    ] as const
  )
    .map(([k, label]) => `<button data-act="cat" data-cat="${k}" aria-selected="${ui.mediaFilter === k}">${label} ${count(k)}</button>`)
    .join("");

  const host = $("media-grid");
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
      const hint = m.kind === "audio" ? "Click to play (as slide audio)" : "Click to show behind the slides (media layer), or drag onto a slide";
      return `<div class="media-tile" data-act="show" data-id="${esc(m.id)}" tabindex="0" role="button" aria-label="${action} ${esc(m.name)}" title="${hint}">
        ${pic}
        <div class="cap">${esc(m.name)}</div>
        <div class="tools">
          <button data-act="media-add" data-id="${esc(m.id)}" title="Add to playlist" aria-label="Add to playlist">${SVG.plus}</button>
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

/** Finds or creates the playlist entry for a media item. */
function playlistIndexForMedia(item: MediaItem): number {
  const existing = lib.playlist.findIndex((p) => songOf(p.songId)?.mediaId === item.id);
  if (existing >= 0) return existing;
  // An audio item plays on the Cue channel and shows nothing (like an empty slide).
  const song: Song =
    item.kind === "audio"
      ? {
          id: uid(),
          kind: "audio",
          title: item.name,
          author: "",
          mediaId: item.id,
          slides: [{ id: uid(), label: "Audio", text: "", audio: { path: item.path, name: item.name } }],
          bg: { kind: "transparent" },
        }
      : {
          id: uid(),
          kind: "media",
          title: item.name,
          author: "",
          mediaId: item.id,
          slides: [{ id: uid(), label: item.kind === "video" ? "Video" : "Image", text: "" }],
          bg: { kind: item.kind, path: item.path },
        };
  lib.songs.push(song);
  return addToPlaylist(song.id);
}

/** Puts a picture or video on a playlist slide: it goes behind that slide and the next ones (mediaCueAt). */
function setSlideMedia(item: number, i: number, id: string): void {
  const song = itemSong(item);
  const m = lib.media.find((x) => x.id === id);
  if (!song || !song.slides[i] || !m || m.kind === "audio" || song.kind === "media") return;
  song.slides[i].media = { id: m.id, kind: m.kind, path: m.path, name: m.name };
  persist();
  renderStack();
  let carried = 0;
  for (let k = i + 1; k < song.slides.length && !song.slides[k].media; k++) carried++;
  toast(`“${m.name}” goes behind slide ${i + 1}${carried ? ` and the next ${plural(carried, "slide")}` : ""}`);
  // Already on air at or after that slide: show it now.
  if (live.item === item && liveOnShown() && mediaCueAt(song, live.slide)?.from === i) showMedia({ ...m, path: localPath(m.path) });
}

/**
 * Drag a picture or video from the Media grid onto a slide. Done with pointer events, not HTML
 * drag-and-drop, which doesn't fire inside the window on Windows while file drops are on.
 */
function initMediaDrag(): void {
  const grid = $("media-grid");
  const stack = $("stack");
  let drag: { id: string; name: string; x: number; y: number; ghost?: HTMLElement; over?: HTMLElement } | null = null;
  let swallowClick = false;

  const end = (drop: boolean): void => {
    const d = drag;
    drag = null;
    if (!d?.ghost) return;
    d.ghost.remove();
    document.body.classList.remove("media-dragging");
    d.over?.classList.remove("drop-target");
    // The pointerup also ends in a click on the tile, which would put the media on air.
    swallowClick = true;
    window.setTimeout(() => (swallowClick = false), 0);
    if (drop && d.over) setSlideMedia(Number(d.over.dataset.item), Number(d.over.dataset.i), d.id);
  };

  grid.addEventListener("pointerdown", (e) => {
    const t = e.target as HTMLElement;
    const tile = t.closest<HTMLElement>(".media-tile");
    if (e.button !== 0 || !tile || t.closest("button")) return;
    const m = lib.media.find((x) => x.id === tile.dataset.id);
    if (m && m.kind !== "audio") drag = { id: m.id, name: m.name, x: e.clientX, y: e.clientY };
  });
  window.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (!drag.ghost) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      drag.ghost = document.createElement("div");
      drag.ghost.className = "drag-ghost";
      drag.ghost.textContent = `${drag.name} → drop on a slide`;
      document.body.append(drag.ghost);
      document.body.classList.add("media-dragging");
    }
    e.preventDefault();
    drag.ghost.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 12}px)`;
    const card = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("#stack .slide[data-item]") ?? undefined;
    if (card !== drag.over) {
      drag.over?.classList.remove("drop-target");
      card?.classList.add("drop-target");
      drag.over = card;
    }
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

/** Wires this module's controls. Called once from main.ts, in the original order. */
export function initMedia(): void {
  initMediaDrag();

  delegate($("media-grid"), "click", (act, el, ev) => {
    const item = lib.media.find((m) => m.id === el.dataset.id);
    if (!item) return;
    if (act === "media-add") {
      ev.stopPropagation();
      playlistIndexForMedia(item);
      toast(`Added “${item.name}” to the playlist`);
    } else if (act === "media-del") {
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
